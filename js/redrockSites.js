import * as THREE from 'three';
import { neon } from './worldObjects/shell.js';
import { plankMaterial } from './worldObjects/planks.js';
import { SFY, sRects, player, gameState, terrainH, pushFeed, enterableZones } from './state.js';
import { addSolidBox, removeSolidBoxes } from './worldkit.js';
import { GHOST_TOWN, AIRFIELD } from './worldPlan.js';
import { frontierModel } from './redrockModels.js';

const PI=Math.PI;
const iron=0x35454b, brass=0xd59738, chalk=0xeee1bd, timber=0x693e25, oak=0xb37943;
const pale=0xb6b5a4, navy=0x192b32, cyan=0x6de3dc;
const solids=[], interiors=[], labBounds=[790,820,-1356,-1332];
export function addSiteSolid(x0,x1,y0,y1,z0,z1) {
  solids.push(addSolidBox(x0,x1,y0,y1,z0,z1,'solid',false));
}

export function clearSites() {
  removeSolidBoxes(solids);
  for(const zone of interiors) {
    const index=enterableZones.indexOf(zone);
    if(index!==-1)enterableZones.splice(index,1);
  }
  interiors.length=0;
  const index=sRects.indexOf(labBounds);
  if(index!==-1)sRects.splice(index,1);
}
const lifts=[
  {x:805,z:-1352,low:SFY,high:.18,down:'B1 • CONTAINMENT',up:'SURFACE'},
  {x:851,z:-1241,low:.18,high:21.02,down:'TOWER LOBBY',up:'CONTROL DECK'}
];

export function nearbyLift() {
  if(gameState.inCar)return null;
  for(const lift of lifts) {
    const {x,z,low,high,down,up}=lift;
    if(Math.hypot(player.x-x,player.z-z)>2.05)continue;
    if(Math.abs(player.y-low)<1)return {x,z,y:low,to:high,label:up};
    if(Math.abs(player.y-high)<1)return {x,z,y:high,to:low,label:down};
  }
  return null;
}

export function rideLift(lift) {
  Object.assign(player,{x:lift.x,y:lift.to+.02,z:lift.z,pvx:0,pvz:0,vy:0,
    peakAirY:lift.to,grounded:true,yaw:Math.PI,pitch:0,slideTimer:0});
  player.mantle.active=false;
  pushFeed('REDROCK 07  /  '+lift.label,'border-l-sky-400');
}

// Cardinal room coordinates keep each solid exactly aligned with its mesh.
// Combine the static trim into one tinted batch per site and lighting type.
function workshop(parent,name) {
  const group=new THREE.Group();
  group.name=name;
  parent.add(group);
  const batches=[[],[]], decks=[], cube=new THREE.BoxGeometry();
  const temp=new THREE.Object3D();
  function room(cx,base,cz,yaw=0) {
    const c=Math.round(Math.cos(yaw)),s=Math.round(Math.sin(yaw));
    const X=(x,z)=>cx+c*x+s*z, Z=(x,z)=>cz+c*z-s*x;
    function interior(title,w,d,h,color=0xffcb8b,power=24,range=12) {
      const rx=(s?d:w)/2,rz=(s?w:d)/2;
      const zone={name:title,minX:cx-rx,maxX:cx+rx,minZ:cz-rz,maxZ:cz+rz,
        minY:base-.45,maxY:base+h,lighting:{owner:group,height:base+Math.min(3.55,h-.6),color,power,range}};
      interiors.push(zone);
      enterableZones.push(zone);
    }
    function solid(x,y,z,w,h,d) {
      const a=X(x,z),b=Z(x,z),rx=(s?d:w)/2,rz=(s?w:d)/2;
      addSiteSolid(a-rx,a+rx,base+y-h/2,base+y+h/2,b-rz,b+rz);
    }
    function box(color,x,y,z,w,h,d,block=false,angle=0,glow=false) {
      temp.position.set(X(x,z),base+y,Z(x,z));
      temp.rotation.set(0,yaw,angle,'YXZ');
      temp.scale.set(w,h,d);
      temp.updateMatrix();
      batches[+glow].push([temp.matrix.clone(),new THREE.Color(color)]);
      if(block)solid(x,y,z,w,h,d);
    }
    // Keep the board direction and top of the separate floor finish.
    // The structural timber underneath still owns the collision shape.
    function deck(x,y,z,w,h,d,alongZ=false) {
      temp.position.set(X(x,z),base+y,Z(x,z));
      temp.rotation.set(0,yaw+(alongZ?PI/2:0),0);
      temp.scale.set(alongZ?d:w,h,alongZ?w:d);
      temp.updateMatrix();
      decks.push(temp.matrix.clone());
    }
    function sign(text,x,y,z,w,h,angle=0,bg='#182c31',fg='#ffe5ab') {
      const board=neon(group,text,X(x,z),base+y,Z(x,z),bg,fg,w,h);
      board.rotation.y=yaw+angle;
    }
    function prop(id,x,y,z,scale=1,angle=0) {
      const model=frontierModel(id);
      model.position.set(X(x,z),base+y,Z(x,z));
      model.rotation.y=yaw+angle;
      model.scale.setScalar(scale);
      group.add(model);
      return model;
    }
    function round(color,x,y,z,r,h,opacity=1) {
      const material=new THREE.MeshStandardMaterial({color,roughness:.27,
        metalness:.35,transparent:opacity<1,opacity,depthWrite:opacity===1});
      const obj=new THREE.Mesh(new THREE.CylinderGeometry(r,r,h,32),material);
      obj.position.set(X(x,z),base+y,Z(x,z));
      group.add(obj);
      return obj;
    }
    function desk(x,z,w=3,console=false) {
      box(console?iron:timber,x,.43,z,w-.16,.86,.82,true);
      box(console?pale:oak,x,.91,z,w,.11,1);
      for(const side of [-1,1]) {
        box(brass,x+side*w*.28,.68,z+.424,.28,.04,.04);
        if(console) {
          box(navy,x+side*w*.235,1.37,z-.22,w*.4,.72,.15);
          box(cyan,x+side*w*.235,1.37,z-.13,w*.35,.57,.03,false,0,true);
          for(let j=0;j<3;j++)box(iron,x+side*w*.235,1.23+j*.12,z-.10,w*(.12+.04*j),.04,.025);
          box(iron,x+side*w*.235,.99,z+.22,.72,.05,.29);
        }
      }
    }
    function stool(x,z) {
      box(oak,x,.52,z,.51,.09,.51);
      for(const a of [-.17,.17])for(const b of [-.17,.17])box(timber,x+a,.25,z+b,.06,.5,.06);
    }
    function bunk(x,z,color) {
      box(iron,x,.3,z,1.2,.56,2.35,true);
      box(chalk,x,.65,z,1.16,.22,2.29);
      box(color,x,.77,z+.31,1.18,.12,1.65);
      box(pale,x,.83,z-.85,.82,.17,.41);
    }
    return {box,deck,sign,prop,solid,round,desk,stool,bunk,interior};
  }
  function finish() {
    batches.forEach((items,i)=>{
      if(!items.length)return;
      const mat=i?new THREE.MeshBasicMaterial():new THREE.MeshStandardMaterial({roughness:.83});
      const mesh=new THREE.InstancedMesh(cube,mat,items.length);
      items.forEach(([m,tint],j)=>{mesh.setMatrixAt(j,m);mesh.setColorAt(j,tint);});
      mesh.castShadow=mesh.receiveShadow=!i;
      group.add(mesh);
    });
    if(decks.length) {
      const mesh=new THREE.InstancedMesh(cube,plankMaterial('aged'),decks.length);
      decks.forEach((matrix,i)=>mesh.setMatrixAt(i,matrix));
      mesh.castShadow=mesh.receiveShadow=true;
      group.add(mesh);
    }
    return group;
  }
  return {room,finish};
}

function buildHangar(site,x,z,dir,index) {
  const {box,sign,prop,solid,desk,stool,interior}=site.room(x,.22,z,dir*PI/2);
  interior('REDROCK  •  HANGAR 0'+(index+1),42,46,11,0xffeed5,180,26);
  solid(0,-.1,0,44,.2,50);
  const stripe=[0xe2aa27,0x529ea6,0xb5482b][index];
  sign(['01    FLIGHT LINE','02    SERVICE','03    TRAINING'][index],0,10.33,25.7,20,2.1);
  // Triangulated roof trusses, gantries and recessed inspection lanes.
  for(const k of [-18,-9,0,9,18]) {
    box(iron,0,9.75,k,42,.3,.36);
    for(let i=0;i<14;i++)box(iron,-19.5+i*3,10.66,k,3.6,.18,.2,false,(i%2?1:-1)*.54);
    for(const side of [-1,1])box(iron,side*20.6,5,k,.56,10,.62,true);
  }
  for(const side of [-1,1]) {
    box(stripe,side*20.96,2.65,0,.07,.76,46);
    box(stripe,side*8,.036,0,.15,.032,39);
    box(stripe,side*18,5.5,25.12,7.8,.95,.09);
    for(let i=-8;i<9;i++)box(chalk,side*10,.038,i*2,.85,.025,.25);
    for(let i=0;i<6;i++) {
      const px=side*(12+i%3*1.6),pz=-18+Math.floor(i/3)*1.6;
      prop('Cargo',px,0,pz,1.45);
      if(i%2)prop('Cargo',px,1.45,pz,1.25);
    }
    solid(side*13.6,1,-17.2,4.65,2,3.2);
    for(let k=0;k<3;k++){
      const pz=-8+k*4;
      box(k%2?iron:stripe,side*18.6,.7,pz,1.2,1.4,3,true);
      for(let j=0;j<4;j++)box(pale,side*17.98,.35+j*.28,pz,.08,.055,2.6);
    }
  }
  box(stripe,0,3,-22.98,40,1,.09);
  sign('RR    /    0'+(index+1),0,6.9,-22.73,12,3);
  desk(0,-20,6,true);
  stool(1.1,-18.8);
  if(index>0) {
    prop('Trainer',0,0,0);
    solid(0,1.05,0,2.4,2.1,12.5);
    solid(0,1.15,-1,12.7,.46,3.6);
  }
}

function baseRooms(site) {
  for(const [i,title] of ['BARRACKS','OPERATIONS','RESEARCH   /   LIFT B1'].entries()) {
    const r=site.room(721+42*i,.18,-1348);
    const {box,sign,prop,desk,bunk,stool}=r;
    r.interior('07   /   '+title,32,15,5.6,0xfff4db,42,15);
    box(pale,0,-.1,0,33,.2,16,true);
    box(iron,0,5.8,0,34,.45,17,true);
    box(pale,0,2.8,-7.8,33,5.6,.38,true);
    for(const side of [-1,1]) {
      box(pale,side*16.3,2.8,0,.38,5.6,16,true);
      box(pale,side*9,2.8,7.8,15,5.6,.37,true);
      for(let j=1;j<=3;j++){
        const x=side*4.45*j;
        box(navy,x,3,8.02,3.3,2,.08);
        box(0x539094,x,3,8.08,3.03,1.68,.06);
        box(iron,x,3,8.15,.11,1.7,.06);
      }
      box(chalk,side*8,5.52,0,10,.09,.59,false,0,true);
      box(iron,side*1.56,1.65,7.75,.2,3.3,.55);
      if(i===0) {
        for(let k=0;k<5;k++) {
          bunk(side*(3+k*2.6),-5,0x4d5843);
          box(iron,side*(4+k*2.6),1.12,6.5,1.55,2.24,.88,true);
          for(let n=0;n<3;n++)box(navy,side*(4+k*2.6),1.8+n*.085,6.03,1.1,.035,.02);
        }
        desk(side*7,.5,5);
        for(let k=-1;k<=1;k++)stool(side*7+k*1.5,1.65);
      } else {
        desk(side*8,-5,6,true);
        desk(side*10,1,4,true);
        stool(side*8,-3.7);
        stool(side*10,2.2);
        for(let k=-1;k<=1;k++) {
          prop(i===2?'CylinderRack':'Cargo',side*14.5,0,k*2,1.25);
          r.solid(side*14.5,.7,k*2,1.2,1.4,1.2);
        }
      }
    }
    box(pale,0,4.45,7.8,3,2.48,.38,true);
    sign(title,0,4.68,8.2,13,1.26);
    if(i===2)liftDoor(r,-4,'B1    /    CONTAINMENT');
    else sign(i?'COMMAND  •  07':'REDROCK  •  07',0,3.4,-7.37,9,1.55);
  }
  for(const side of [-1,1]){
    const r=site.room(801+side*16,.18,-1204);
    r.interior('REDROCK CHECKPOINT',8.5,7.5,4);
    r.box(iron,0,-.1,0,9,.2,8,true);
    r.box(pale,0,2,-3.85,9,4,.3,true);
    r.box(iron,0,4,0,10,.4,9,true);
    for(const s of [-1,1]){
      r.box(pale,s*4.35,2,0,.3,4,8,true);
      r.box(pale,s*2.78,2,3.8,3.4,4,.3,true);
      r.box(navy,s*2.78,2.18,4,2.78,1.21,.12);
    }
    r.desk(0,-2,3,true);
    r.stool(-1,-.8);
    r.sign('CHECKPOINT',0,3.39,4.06,6,.86);
  }
  const lobby=site.room(851,.18,-1240);
  lobby.interior('CONTROL TOWER',9.6,9.6,6);
  lobby.box(iron,0,-.1,0,10,.2,10,true);
  lobby.box(pale,0,10,-4.8,10,20,.4,true);
  for(const s of [-1,1]) {
    lobby.box(pale,s*4.8,10,0,.4,20,10,true);
    lobby.box(pale,s*3.2,10,4.8,3.6,20,.4,true);
  }
  lobby.box(pale,0,11.5,4.8,3,17,.4,true);
  lobby.sign('FLIGHT CONTROL',0,4.8,5.13,9,1.3);
  liftDoor(lobby,-1,'CONTROL DECK');
  const deck=site.room(851,21.02,-1240);
  deck.interior('CONTROL DECK',14.5,12.5,5);
  deck.box(iron,0,-.5,0,17,1,15,true);
  deck.box(iron,0,5,0,17,.7,15,true);
  deck.box(iron,0,8.6,0,.3,7,.3);
  deck.box(0xff3922,0,12,0,.35,.45,.35,false,0,true);
  for(const s of [-1,1]) {
    deck.box(iron,s*7.3,.56,0,.32,1.12,13,true);
    deck.box(iron,0,.56,s*6.3,15,1.12,.32,true);
    for(let k=-1;k<=1;k++)deck.box(iron,s*7.3,2.5,k*6.3,.28,5,.28);
    deck.desk(s*4.5,-4.9,4.4,true);
    deck.stool(s*4.5,-3.6);
  }
  liftDoor(deck,-1,'GROUND FLOOR');
}

function liftDoor(r,z,title) {
  r.box(navy,0,1.61,z-1.53,3.8,3.22,.32,true);
  for(const s of [-1,1]) {
    r.box(iron,s*1.8,1.61,z,.22,3.22,3.15,true);
    r.box(cyan,s*1.8,1.5,z+1.6,.11,2.95,.06,false,0,true);
  }
  r.box(brass,0,.016,z,3.5,.03,3.16);
  r.sign(title,0,1.84,z-1.22,2.93,.56);
  r.box(cyan,0,2.72,z-1.35,2.92,.055,.06,false,0,true);
  r.box(iron,0,3.24,z,3.8,.18,3.16);
  r.sign(title,0,3.56,z+1.52,5,.69);
}

function containment(parent) {
  const site=workshop(parent,'B1 • Containment');
  const r=site.room(805,SFY,-1344), occupants=[];
  r.interior('B1   /   XENOBIOLOGY',30,24,4.65,0x6af6ef,96,18);
  sRects.push(labBounds);
  r.box(navy,0,-.12,0,30,.24,24);
  r.box(iron,0,4.55,0,30,.26,24,true);
  liftDoor(r,-8,'07    /    SURFACE');
  for(const s of [-1,1]) {
    r.box(iron,14.9*s,2.2,0,.22,4.4,24,true);
    r.box(iron,0,2.2,11.9*s,30,4.4,.22,true);
    r.box(cyan,2*s,.012,0,.09,.018,20,false,0,true);
    r.box(cyan,6*s,4.37,0,.28,.06,21,false,0,true);
    r.desk(s*6,-9,5,true);
    r.desk(s*7,9,6,true);
    for(let i=0;i<3;i++){
      const x=s*6,z=(i-1)*5;
      r.round(iron,x,.33,z,1.47,.66);
      r.round(cyan,x,.68,z,1.32,.08);
      r.round(0x36e1c5,x,2.12,z,1.24,2.9,.29);
      r.round(iron,x,3.81,z,1.43,.62);
      r.solid(x,2,z,2.48,4,2.48);
      for(const a of [-1,1]) {
        r.box(iron,x,.35+1.7,z+a*1.24,.2,3.27,.21);
        r.box(cyan,x-s*.12,2,z+a*1.24,.06,2.7,.1,false,0,true);
      }
      const alien=r.prop('Visitor',x,1.14,z,1,-s*PI/2);
      alien.material=alien.material.clone();
      alien.material.userData.shared=false;
      alien.material.emissive.set(0x0d5744);
      occupants.push(alien);
      r.sign('X  /  0'+(i+(s<0?1:4)),x-s*1.47,.39,z,1.1,.4,-s*PI/2);
      r.prop('CylinderRack',s*12,0,z,1.4);
      r.solid(s*12,1,z,1.45,2,1.45);
    }
    for(let j=0;j<7;j++)r.box(0x52646d,s*(1+j*2),.005,0,.022,.008,24);
  }
  r.sign('B1     •     XENOBIOLOGY',0,3,11.6,10,1.1,PI);
  const group=site.finish();
  return (eye,time)=>{
    group.visible=eye.y<0 && Math.abs(eye.x-805)<34 && Math.abs(eye.z+1344)<30;
    if(group.visible)occupants.forEach((o,i)=>{
      o.position.y=1.13+SFY+.13*Math.sin(time*1.3+i);
      o.rotation.z=.09*Math.sin(time*.87+i);
    });
  };
}

function storefront(site,side,index,title) {
  const {x,z,h}=GHOST_TOWN;
  const r=site.room(x+side*22,h+.16,z+(index-2)*27,-side*PI/2);
  const {box,desk,stool,sign,prop,solid,bunk}=r;
  const paint=[0x98533b,0x617975,0xb69268,0x7e523c,0x8b8262][(index+side+1)%5];
  const height=4.7+(index%3)*.63;
  box(timber,0,-.14,1,16,.26,16,true);
  r.deck(0,.01,1,15.79,.048,16,true);
  r.interior('MERCY  /  '+title,15.7,13.8,height,0xffc07b,45,14);
  // Split shopfront with two open windows, a recessed doorway and boardwalk.
  for(const s of [-1,1]){
    box(paint,s*7.85,height/2,0,.3,height,14,true);
    box(timber,s*4.65,.58,6.88,6.7,1.16,.3,true);
    box(paint,s*4.65,(height+2.8)/2,6.88,6.7,height-2.8,.3,true);
    for(const k of [1.48,7.6])box(timber,s*k,1.9,6.88,.64,3.8,.36,true);
    box(oak,s*4.55,1.15,6.88,6,.16,.67);
    box(timber,s*4.65,1.96,6.88,.12,1.68,.25);
    if(index%2===0 || s<0)box(0x886040,4.65*s,1.98,7.12,6,.24,.13,false,.2*s);
    for(const k of [2.55,7.4])box(timber,s*k,1.68,8.82,.24,3.36,.24,true);
    box(oak,s*6.12,1.06,8.82,2.6,.14,.14);
    box(timber,s*7.68,2.12,0,.28,.31,14);
    box(timber,s*7.68,3.76,0,.28,.31,14);
  }
  box(paint,0,height/2,-6.85,16,height,.3,true);
  box(timber,0,(height+3)/2,6.88,3,height-3,.31,true);
  box(timber,0,height,0,16.8,.36,14.9,true);
  box(oak,0,3.32,8,16.45,.21,2.84);
  box(paint,0,height,6.93,15.9,1.8,.41);
  box(timber,0,height+.98,6.93,16.54,.25,.62);
  sign(title,0,height+.05,7.66,13.6,1.74,0,'#412719','#efd198');
  for(const side of [-1,1]) {
    box(timber,side*6.5,height,7.36,.4,1.95,.48);
    for(let j=0;j<10;j++)box(j%3?oak:timber,side*(1.82+j*.62),.54,7.08,.58,1.06,.08);
  }
  for(let k=-7;k<=7;k++) {
    box(timber,k,height/2,-6.67,.049,height,.067);
    box(timber,k,3.19,8,.12,.17,2.9);
    if(k%3===0)box(timber,k,height-.28,0,.32,.24,13.7);
  }
  box(iron,0,height-.7,.5,.05,1.2,.05);
  box(0xffb853,0,height-1.38,.5,.34,.46,.34,false,0,true);
  if(title==='SHERIFF' || title==='MERCY BANK') {
    desk(-2,0,6);
    stool(-2,-1.26);
    for(let j=4;j<=10;j++)box(iron,2+j*.52,1.9,-1,.085,3.8,.09);
    solid(5.85,1.9,-1,3.6,3.8,.14);
    box(iron,4.85,3.8,-1,5.8,.16,.17);
    box(iron,5.85,.18,-1,3.6,.14,.14);
    box(iron,2,1.92,-4,.18,3.84,5.9,true);
    if(title==='SHERIFF') {
      bunk(6,-4,timber);
      prop('Bones',4,.03,-4);
      sign('WANTED',-3,2.38,-6.4,2,2.45);
    }else{
      box(iron,-3,1.3,-5.62,2.4,2.6,2,true);
      box(brass,-3,1.37,-4.6,.7,.19,.1);
      prop('Luggage',4,0,-3);
      for(let i=0;i<8;i++)box(brass,3+i*.44,.14,-5,.4,.26,.69);
    }
  } else if(title==='HOTEL' || title==='INFIRMARY') {
    for(const s of [-1,1])for(let j=0;j<3;j++)bunk(s*5,-4+j*3.5,title==='HOTEL'?0x8e4137:0xd5c898);
    desk(0,-4,3);
    prop('Luggage',-2.6,0,-4,.76);
    prop('Bones',5,.84,-4,.85);
  } else if(title==='CHAPEL') {
    for(const s of [-1,1])for(let j=0;j<4;j++){
      box(timber,4*s,.4,-1+j*1.85,4,.8,.64,true);
      box(oak,4*s,.9,-.7+j*1.85,4,.61,.12);
    }
    desk(0,-5,2);
    box(chalk,0,2.54,-6.58,.28,2.57,.11);
    box(chalk,0,2.95,-6.58,1.58,.26,.11);
    box(timber,0,height+1.46,-4,2.7,2.8,2.7);
    box(iron,0,height+3,-4,3.2,.4,3.2);
  } else {
    const forge=title==='BLACKSMITH';
    desk(-2,-.6,6.7);
    for(let j=0;j<3;j++)stool(-4+j*1.5,.55);
    for(let j=0;j<3;j++) {
      box(oak,-2,.49+j*.94,-6,9,.14,.95);
      for(let k=0;k<8;k++) {
        if((k+j)%4===0)continue;
        box([iron,paint,brass,chalk][(k+j)%4],-5.6+k,.82+j*.94,-6,.63,.55,.62);
      }
    }
    solid(-2,1.5,-6,9,3,1);
    for(const k of [-6.35,2.38])box(timber,k,1.48,-6,.2,2.96,1);
    if(forge){
      box(iron,5,1.8,-5,3.5,3.6,2.6,true);
      box(navy,5,1.54,-3.6,2,1.3,.26);
      box(iron,5,height,-5,1.44,4,1.69);
      box(iron,4,.48,1,.8,.96,.78,true);
      box(iron,4,1.07,1,1.45,.28,.78);
    }else{
      prop('Luggage',4,.03,-3);
      prop('Cargo',5.7,0,-4,1.54);
      solid(5,.65,-3.5,3,1.3,2.2);
    }
    if(index%2===0)prop('Bones',-3,.04,3.45,1.16,.7);
  }
}

function buildMercy(parent) {
  const site=workshop(parent,'Mercy • 1887');
  const {x,h,z}=GHOST_TOWN;
  const r=site.room(x,h,z);
  const west=['DEPOT','GENERAL STORE','SHERIFF','HOTEL','STAGECOACH'];
  const east=['BLACKSMITH','INFIRMARY','MERCY BANK','POST OFFICE','CHAPEL'];
  west.forEach((title,i)=>storefront(site,-1,i,title));
  east.forEach((title,i)=>storefront(site,1,i,title));
  for(const side of [-1,1]) {
    r.box(timber,side*8,3.4,-82,.52,6.8,.52,true);
    r.box(oak,side*6.85,5.44,-82,3.81,.37,.37,false,side*-.69);
    for(let j=-3;j<3;j++){
      const a=side*10,b=(j+.5)*27;
      r.box(timber,a,1.05,b,.2,2.1,.2,true);
      r.box(timber,a,.94,b+1.4,.2,.2,3.1);
      if(j%2===0)r.prop('Bones',a-side*1.9,.08,b+3,1.12,j);
    }
    for(let j=0;j<10;j++){
      const a=side*(37+j%2*5),b=35+Math.floor(j/2)*4;
      r.box(timber,a,.66,b,.15,1.36,.14,false,.06*(j-3));
      r.box(timber,a,.94,b,.72,.14,.15);
    }
  }
  r.box(timber,0,6.51,-82,17,.61,.58);
  r.sign('M E R C Y   •   1887',0,5.89,-82.4,11,1.74,PI,'#513121');
  for(const [a,b] of [[7,-43],[-7,17],[9,65],[-35,-52]]) {
    r.prop('Cartwreck',a,.01,b,1.45,a);
    r.solid(a,.64,b,3,1.3,3);
  }
  // Water tower above the roofs at the end of Main Street.
  for(const a of [-1,1])for(const b of [-1,1]) {
    r.box(timber,-23+a*2.6,5,77+b*2.6,.45,10,.45,true);
    r.box(oak,-23,5,77+b*2.6,9.6,.27,.25,false,a*.99);
  }
  r.round(oak,-23,12.5,77,4.2,5.8);
  for(const y of [10,12.5,15])r.round(iron,-23,y,77,4.27,.18);
  r.sign('MERCY',-23,12.5,72.7,5,1.42,PI,'#502d1b');
  return site.finish();
}

function eagleRim(parent) {
  const site=workshop(parent,'Eagle Rim overlook');
  const r=site.room(2752,142.18,-1853);
  r.box(timber,0,-.18,0,7,.36,30,true);
  r.deck(0,0,0,7,.06,29.98);
  for(const s of [-1,1]) {
    for(let i=-5;i<=5;i++) {
      const z=i*2.96;
      const depth=Math.max(1,143-terrainH(2752+s*3.3,-1853+z));
      r.box(timber,s*3.3,(1-depth)/2,z,.24,depth+1,.24);
    }
    r.box(iron,3.3*s,1,0,.28,.13,30);
    r.solid(3.3*s,.54,0,.23,1.08,30);
    r.box(timber,3.3*s,-.56,0,.4,.56,30);
    r.box(timber,3*s,1.64,15,.25,3.28,.25,true);
  }
  r.sign('EAGLE RIM    /    142 m',0,3.2,15,6.8,1.06,0,'#56321b');
  r.box(iron,0,1,-14.8,6.8,.13,.28);
  r.solid(0,.54,-14.8,6.8,1.08,.24);
  for(let k=-1;k<=1;k++)r.box(timber,k*1.66,.52,-14.8,.19,1.04,.19);
  return site.finish();
}

export const PAD={x:744,z:-1245};
export function buildSites(parent) {
  const site=workshop(parent,'Redrock 07 • facilities');
  const {rz,hangerX0,hangerX1}=AIRFIELD;
  buildHangar(site,(hangerX0+hangerX1)/2,rz,1,0);
  buildHangar(site,650,rz+57,1,1);
  buildHangar(site,919,rz-57,-1,2);
  baseRooms(site);
  const r=site.room(PAD.x,.22,PAD.z);
  r.box(iron,0,-.04,0,25,.08,25,true);
  for(const side of [-1,1]) {
    r.box(chalk,side*2,.022,0,.86,.035,7);
    r.box(brass,side*11,.022,0,.31,.03,22);
    r.box(brass,0,.022,side*11,22,.03,.31);
  }
  r.box(chalk,0,.022,0,4,.035,.84);
  const ring=new THREE.Mesh(new THREE.RingGeometry(7.64,8.05,64),new THREE.MeshBasicMaterial({color:chalk}));
  ring.rotation.x=-PI/2;
  ring.position.set(PAD.x,.269,PAD.z);
  parent.add(ring);
  const facilities=site.finish();
  const lab=containment(parent), town=buildMercy(parent), overlook=eagleRim(parent);
  const signs=[];
  for(const [x,z,title,yaw] of [[1360,-994,'40   /   COPPER NARROWS',-PI/2],
      [1840,-1436,'NARROWS TRAIL',-PI/2],[2280,-1463,'EAGLE RIM',-PI/2],
      [2500,-1348,'SALT WASH',-PI/2],[3617,-1205,'MERCY   /   400 m',-PI/2]]) {
    const stop=workshop(parent,title),post=stop.room(x,terrainH(x,z),z,yaw);
    for(const s of [-1,1])post.box(iron,s*2.4,1.96,0,.18,5,.18);
    post.sign(title,0,3.68,0,8,1.6,0,'#135549','#fff3ca');
    signs.push({x,z,group:stop.finish()});
  }
  return (eye,time)=>{
    facilities.visible=Math.abs(eye.x-790)<780 && Math.abs(eye.z-rz)<670;
    town.visible=Math.hypot(eye.x-GHOST_TOWN.x,eye.z-GHOST_TOWN.z)<790;
    overlook.visible=Math.hypot(eye.x-2752,eye.z+1853)<550;
    lab(eye,time);
    for (const s of signs)s.group.visible=Math.hypot(eye.x-s.x,eye.z-s.z)<300;
  };
}
