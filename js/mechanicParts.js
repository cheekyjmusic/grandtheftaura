import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { carPaint } from './carPaint.js';

import { simplifyVehicle } from './vehicleLod.js';
import { wings } from './mechanicShop.js';

// Dimensions are in the unscaled GLB chassis frame.
const fit = {
  mustang:  {deck:.989, z:-2.11, width:1.65},
  supercar: {deck:.934, z:-1.93, width:1.92},
  traffic:  {deck:1.008,z:-2.18, width:1.56}
};
export function canCustomize(car) {
  return !car.isTank && Object.hasOwn(fit,car.root.userData.carModel);
}

const rims = new Map();
export function rim(style) {
  if (rims.has(style)) return rims.get(style);
  const spokes = [0,5,10,7][style];
  const parts = [
    new T.TorusGeometry(.96,.055,10,48),
    new T.CylinderGeometry(.23,.23,.15,24).rotateX(Math.PI/2),
    new T.CylinderGeometry(1,1,.42,48,1,true).rotateX(Math.PI/2).translate(0,0,-.2)
  ];
  for (let i=0;i<spokes;i++) {
    const angle=i*2*Math.PI/spokes;
    for(const side of style===3?[-1,1]:[0]) {
      parts.push(new T.BoxGeometry(style===1?.21:.083,.83,.075)
        .rotateZ(side*.16).translate(side*.086,.56,0).rotateZ(angle));
    }
    parts.push(new T.CylinderGeometry(.031,.031,.05,8).rotateX(Math.PI/2)
      .translate(0,.154,.083).rotateZ(angle));
  }
  const material=new T.MeshStandardMaterial({
    color:[0,0xe3ebf0,0xe3a255,0x59606d][style],metalness:.77,roughness:.25,side:T.DoubleSide
  });
  material.userData.authoredPBR=material.userData.shared=true;
  const mesh=new T.Mesh(mergeGeometries(parts),material);
  rims.set(style,mesh);
  return mesh;
}

export function setupCar(v) {
  if (v.custom) return v.custom;
  const body=[], glass=[], factory=[];
  v.chassis.traverse(o=>{
    if (o.userData.factoryWing) factory.push(o);
    if (o.userData.slot==='paint') body.push(o);
    if (o.userData.slot==='glass') glass.push(o);
  });
  const paint=carPaint(body[0].material.color.getHex(),{side:T.DoubleSide});
  paint.userData.authoredPBR=true;
  const tint=glass[0].material.clone();
  const wheels=v.wheelSpinners.map((spinner,i)=>{
    const rubber=spinner.children[0];
    rubber.geometry.computeBoundingBox();
    const local=rubber.geometry.boundingBox;
    const pivot=v.wheelPivots[i];
    return {spinner,pivot,height:pivot.position.y,stock:spinner.children.slice(1),
      side:Math.sign(pivot.position.x), depth:Math.max(Math.abs(local.min.x),Math.abs(local.max.x)),
      radius:(local.max.y-local.min.y)/2};
  });
  const original={paint:'#'+paint.color.getHexString(),tint:36,rim:0,size:100,wing:factory.length?0:1,exhaust:'',nitro:0};
  v.custom={body,glass,factory,paint,tint,wheels,original,values:{...original},radius:v.wheelRadius};
  return v.custom;
}

export function customize(v,key,value) {
  const c=setupCar(v), mount=fit[v.root.userData.carModel];
  c.values[key]=value;
  if(key==='paint') {
    c.paint.color.set(value);
    for (const o of c.body) o.material=c.paint;
  }
  if(key==='tint') {
    c.tint.opacity=value/100;
    c.tint.color.set(0x537380).lerp(new T.Color(0x080a10),Math.max(0,(value-36)/64));
    for (const o of c.glass) o.material=c.tint;
    v.windowMaterial=c.tint;
  }
  if(key==='size') {
    const scale=value/100;
    for(const wheel of c.wheels) {
      wheel.spinner.scale.set(scale,scale,scale);
      wheel.pivot.position.y=wheel.height+wheel.radius*(scale-1);
    }
    v.wheelRadius=c.radius*scale;
  }
  if(key==='rim') {
    for(const w of c.wheels) {
      for(const part of w.stock) part.visible=!value;
      w.rim?.removeFromParent();
      if (!value) continue;
      const face=w.rim=rim(value).clone();
      face.rotation.y=w.side*Math.PI/2;
      face.position.x=w.side*(w.depth+.008);
      face.scale.setScalar(w.radius*(v.model==='mustang'?.84:.74));
      w.spinner.add(face);
    }
  }
  if(key==='wing') {
    for(const o of c.factory) o.visible=value===0;
    c.wing?.removeFromParent();
    if(value<2) return;
    const wing=c.wing=wings[value-2].clone();
    const parent=v.model==='mustang' && v.trunkPivot ? v.trunkPivot : v.chassis;
    const width=mount.width*[1,1.03,.89,.88][value-2];
    wing.scale.set(width,width,width*.78);
    wing.rotation.y=Math.PI;
    wing.position.set(0,mount.deck,mount.z-(value<=3?.06:0));
    if(parent!==v.chassis) wing.position.sub(parent.position);
    parent.add(wing);
  }
  if(key==='exhaust') {
    const pipe=v.chassis.getObjectByName('factoryExhaust');
    if(!pipe) return;
    c.stockExhaust??=pipe.material;
    c.finish??=new T.MeshStandardMaterial({metalness:.52,roughness:.26,side:T.DoubleSide});
    if(value) c.finish.color.set(value);
    pipe.material=value?c.finish:c.stockExhaust;
    for(const flame of [v.flameL,v.flameR]) {
      flame?.material?.uniforms?.jetColor?.value.set(value||0);
    }

  }
}

// Customized cars need their own silhouettes, including the selected wing.
export function refreshLevels(v) {
  if(!v.lod) return;
  // A parked car can be showing only its proxy when a world loads.
  const hidden=v._lodFull?.filter(branch=>!branch.visible) ?? [];
  for(const branch of hidden) branch.visible=true;
  if(v._lodProxy) v._lodProxy.visible=false;
  const levels=[.073,.185].map(step=>{
    const {geo,colors}=simplifyVehicle(v.root,step);
    geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));
    return geo;
  });
  if(v.lod.custom) for(const geo of v.lod.geometries) geo.dispose();
  v.lod={geometries:levels,material:v.lod.material,custom:true};
  for(const branch of hidden) branch.visible=false;
  if(v._lodProxy) {
    v._lodProxy.geometry=levels[v._detailLevel===2?1:0];
    v._lodProxy.visible=v._detailLevel===1 || v._detailLevel===2;
  }
}
