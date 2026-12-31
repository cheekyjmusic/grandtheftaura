import * as T from 'three';

// Temporary EVA shell. Keep the original skeleton and animation clips.
export function fitSuit(rig){
  const pieces=[];
  const white=0xe1e8f1,graphite=0x293645,orange=0xff7026;
  function part(bone,color,x,y,z,w,h,d,square=false){
    const geo=square?new T.BoxGeometry(w,h,d):new T.SphereGeometry(.5,16,12).scale(w,h,d);
    const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({color,roughness:color===graphite ? .28 : .64,
      emissive:color,emissiveIntensity:.19,fog:false}));
    mesh.position.set(x,y,z);
    mesh.userData.noDetailCull=true;
    bone.add(mesh);
    pieces.push(mesh);
  }
  const {tpHead:head,tpTorso:body}=rig;
  part(head,white,0,.116,0,.43,.46,.46);
  part(head,graphite,0,.12,-.079,.417,.36,.42);
  part(head,0xb87820,0,.12,-.105,.401,.331,.397);
  part(body,graphite,0,.546,0,.45,.115,.39);
  part(body,white,0,.21,0,.61,.77,.47);
  part(body,graphite,0,.25,.258,.42,.61,.235,true);
  part(body,white,0,.25,.316,.389,.55,.16,true);
  part(body,orange,0,.35,.4,.39,.08,.018,true);
  part(body,graphite,0,.31,-.22,.28,.21,.08,true);
  for(const s of ['L','R']){
    const arm=rig['tpArm'+s], forearm=rig['tpElbow'+s];
    const leg=rig['tpLeg'+s],shin=rig['tpKnee'+s];
    part(arm,white,0,-.11,0,.216,.419,.23);
    part(arm,orange,0,-.08,0,.226,.115,.24);
    part(forearm,white,0,-.108,0,.19,.37,.19);
    part(forearm,graphite,0,-.305,0,.16,.234,.185);
    part(leg,white,0,-.168,0,.26,.585,.297);
    part(shin,graphite,0,0,0,.246,.195,.284);
    part(shin,white,0,-.18,0,.225,.428,.254);
    part(shin,graphite,0,-.381,-.048,.21,.15,.335,true);
  }
  return visible=>{for(const mesh of pieces)mesh.visible=visible;};
}
