// Browser console: await (await import('./tools/check.mjs')).check()
import {traceSolid} from '../js/items.js';
import {worldBoxes} from '../js/state.js';
import {getPrefab,hasPrefab,resolveMat,groundTexture,addSolidBox,removeSolidBox} from '../js/worldkit.js';
import {expandDistricts} from '../js/worldObjects/index.js';
import {DISTRICTS} from '../js/worldData.js';
import {registerFoliage,leafMaterial} from '../js/worldObjects/foliage.js';
import {hydrantGroup,hydrantParts} from '../js/worldObjects/hydrant.js';
export function check(){
  const assert=(ok,msg)=>{if(!ok)throw Error(msg)};
  const layers=expandDistricts(DISTRICTS).filter(r=>r.id.startsWith('sunnyvale/blk_')&&r.id.endsWith('_2'));
  const counts={};
  for(const layer of layers){
    const z=layer.at[1],expected=z<=-72?'concrete':z>=0?'sand':'grass';
    assert(layer.surface===expected,layer.id);counts[expected]=(counts[expected]||0)+1;
  }
  assert(counts.grass===5 && counts.sand===10 && counts.concrete===15,'Sunnyvale blocks');
  const before=resolveMat('palmFrond');registerFoliage();assert(before===resolveMat('palmFrond'),'frond reuse');
  const model=hydrantParts(),legacy=hydrantGroup(),data=getPrefab('prop_hydrant_s').build();
  assert(hasPrefab('prop_hydrant') && JSON.stringify(model)===JSON.stringify(data.parts),'hydrant registration');
  model.forEach((a,i)=>assert(legacy.children[i].position.toArray().every((v,j)=>v===a.p[j]),'hydrant pivot'));
  const textures=[groundTexture('grass'),leafMaterial().map,resolveMat('bark').map].map(t=>({
    source:t.userData.src?.startsWith('data:')?'override':t.userData.src,width:t.image.width,height:t.image.height}));
  for(const t of textures)assert(t.width>4 && t.height>4,'pending texture '+t.source);
  const rays=[];let seed=7124;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(let i=0;i<80;i++){
    const x=rand()*160-80,z=rand()*160-80,y=rand()*4;
    rays.push([x,y,z,x+rand()*44-22,y+rand()*6-3,z+rand()*44-22]);
  }
  const start=performance.now(),refs=rays.map(a=>traceSolid(...a,worldBoxes)),split=performance.now();
  rays.forEach((a,i)=>{const q=traceSolid(...a);assert(q.nearestBox===refs[i].nearestBox&&q.nearestT===refs[i].nearestT,'ray '+i)});
  const end=performance.now();
  const glass=addSolidBox(-8.002,-7.998,550,551,-9,-7,'window_glass',false);
  const wall=addSolidBox(-6,-5,550,551,-9,-7,'solid',false);
  try{
    assert(traceSolid(-84,550.3,-8,26,550.3,-8).nearestBox===glass,'glass order');
    assert(traceSolid(-8,550,-8,-8,550,-8).nearestBox===glass,'stationary');
    assert(traceSolid(-8,548,-8,-8,555,-8).nearestBox===glass,'vertical');
    removeSolidBox(glass);
    assert(traceSolid(-84,550.3,-8,26,550.3,-8).nearestBox===wall,'wall after glass removal');
  }finally{if(worldBoxes.includes(glass))removeSolidBox(glass);removeSolidBox(wall);}
  return {counts,textures,rays:rays.length,referenceMs:split-start,indexedMs:end-split};
}
