// Run from a booted game with await (await import('./tools/redrock-check.mjs')).check()
import * as THREE from 'three';
import { collidesHorizontally, computeSupportFloor, SFY, terrainH, enterableZones, sewerOK } from '../js/state.js';
import { GHOST_TOWN } from '../js/worldPlan.js';
import { frontierModel } from '../js/redrockModels.js';
import { seedDesert } from '../js/redrock.js';

export function check() {
  const assert=(ok,msg)=>{if(!ok)throw new Error(msg);};
  for(const id of ['Kestrel','Rotor','Sentry','Bones','Visitor','Trainer','Cargo','Thorn','Briar','Cartwreck','Scree','CylinderRack','Luggage']) {
    const mesh=frontierModel(id);
    assert(mesh.geometry.attributes.color && mesh.geometry.attributes.position.array.every(Number.isFinite),id);
  }
  let doors=0;
  function walk(x,z,dx,dz,n,foot=terrainH(x,z)) {
    for(let i=0;i<=n*4;i++){
      const a=x+dx*i/4,b=z+dz*i/4;
      assert(!collidesHorizontally(a,b,foot,1.8,.4),'Blocked at '+[a,foot,b]);
      const h=computeSupportFloor(a,b,foot,.4);
      assert(Math.abs(foot-h)<.43,'Step at '+[a,foot,b]);
      foot=h;
    }
    doors++;
  }
  for(let j=-2;j<=2;j++)for(const side of [-1,1])walk(GHOST_TOWN.x,GHOST_TOWN.z+j*27,side,0,20);
  for(const x of [721,763,805])walk(x,-1336,0,-1,16);
  for(const x of [785,817])walk(x,-1198,0,-1,6);
  walk(851,-1232,0,-1,9);
  walk(851,-1241,0,1,5,21.02);
  walk(805,-1352,0,1,18,SFY);
  assert(sewerOK(805,-1352,.4) && !sewerOK(821,-1352,.4),'Containment bounds');
  assert(collidesHorizontally(811,-1344,SFY,1.8,.4),'Specimen tubes');
  for(const [x,z,dx] of [[676,-1290,-1],[680,-1233,-1],[889,-1347,1]])walk(x,z,dx,0,15);
  walk(2752,-1815,0,-1,51);
  assert(collidesHorizontally(2752,-1867.8,142.18,1.8,.4),'Overlook railing');
  assert(enterableZones.filter(z=>z.name?.startsWith('MERCY  /')).length===10,'Mercy interiors');

  // Use a separate instance pool so this check never alters the player's save.
  const scene=new THREE.Group(), desert=seedDesert(scene);
  const plants=[...desert.cells.values()].flatMap(chunk=>chunk.plants);
  assert(plants.length>2500,'Sparse cacti');
  const chunk=[...desert.cells.values()].find(c=>c.plants.length && c.x>1600 && c.z>-1700);
  const p=chunk.plants[0], mat=new THREE.Matrix4();
  const car={x:p.x+3.8,y:p.y+6,z:p.z,speed:50,velX:50,velZ:0,yaw:Math.PI/2,carScale:1};
  desert.update(.1,0,p,[car]);
  assert(!p.fallen,'Car above cactus');
  car.y=p.y;
  desert.update(.1,.1,p,[car]);
  for(let j=0;j<10;j++)desert.update(.1,.2+j*.1,p,[]);
  chunk.thorns.getMatrixAt(0,mat);
  assert(p.fallen && mat.elements[4]>.7*p.scale,'Swept car impact');
  assert(scene.children.some(o=>o.name==='Briar' && o.visible && o.rotation.z!==0),'Rolling tumbleweeds');
  for(const mesh of scene.children)if(mesh.isInstancedMesh)mesh.dispose();
  return {doors,cacti:plants.length};
}
