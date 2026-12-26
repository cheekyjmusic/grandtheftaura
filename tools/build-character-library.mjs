import { fitBody } from './fit-character.mjs';
import fs from 'node:fs';
import * as THREE from '../vendor/three.module.js';

// Generate the interchangeable mesh library using the game's bind pose and UV layout.
const source = fs.readFileSync('js/characterModels.js', 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export /gm, '');
const api = new Function('THREE', 'makeMat', source + `
return {MeshAcc,tube,buildHand,armWeights,armSlant,legWeights,torsoWeights,bodyAO,headProfile,resolveBodyShape,makeBodyProfiles,resolveCoverage,createSkeletonRig,buildBodySkin,
  buildBareFoot,buildClothing,buildShoes,getHairGeo,buildHatAcc,buildGlassesMeshNew,buildBackpackMesh,rgbOf};
`)(THREE, color => new THREE.MeshStandardMaterial({color}));
const tops = ['tshirt','tank','longsleeve','hoodie','jacket','suit','labcoat','cop'];
const bottoms = ['pants','cargo','shorts','skirt','sweatpants'];
const shoes = ['sneakers','boots','dress','sandals'];
const hairstyles = ['buzz','fade','parted','pompadour','spiky','curly','afro','mohawk','bob','long','ponytail','pigtails','bun','balding','short'];
const rgb = api.rgbOf;
const white = rgb(0xffffff);
const neutral = {bodyC:white,undershirtC:white,pantsC:white,cuffC:white,beltC:white,buckleC:white,tieC:white};

function exportLibrary(type, lod, shape) {
  const S = api.resolveBodyShape(shape, type === 'kid' ? 'child' : 'adult');
  const P = api.makeBodyProfiles(S);
  const rig = api.createSkeletonRig(S);
  rig.hip.position.y = 0;
  rig.hip.updateMatrixWorld(true);
  const doc = {asset:{version:'2.0',generator:'Grand Theft Aura character library'},
    scene:0,scenes:[{nodes:[0]}],nodes:[{name:type,children:[]}],meshes:[],skins:[],
    buffers:[{byteLength:0}],bufferViews:[],accessors:[],
    materials:[{name:'Character surface',pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:.78}}]};
  const chunks = [];
  let size = 0;
  function accessor(array, itemSize, target) {
    const bytes = Buffer.from(array.buffer,array.byteOffset,array.byteLength);
    const padding = (4 - bytes.length % 4) % 4;
    const view = doc.bufferViews.push({buffer:0,byteOffset:size,byteLength:bytes.length,...(target?{target}:{})})-1;
    chunks.push(bytes,Buffer.alloc(padding));
    size += bytes.length + padding;
    const componentType = array instanceof Float32Array ? 5126 : array instanceof Uint32Array ? 5125 : 5123;
    const a = {bufferView:view,componentType,count:array.length/itemSize,type:({1:'SCALAR',2:'VEC2',3:'VEC3',4:'VEC4',16:'MAT4'})[itemSize]};
    if(itemSize===3 && target===34962){
      a.min=[Infinity,Infinity,Infinity];a.max=[-Infinity,-Infinity,-Infinity];
      for(let i=0;i<array.length;i++) {const k=i%3;a.min[k]=Math.min(a.min[k],array[i]);a.max[k]=Math.max(a.max[k],array[i]);}
    }
    return doc.accessors.push(a)-1;
  }
  const boneNodes = rig.bones.map(b => doc.nodes.push({name:b.name,translation:b.position.toArray()})-1);
  rig.bones.forEach((b,i)=>{
    const parent = rig.bones.indexOf(b.parent);
    const children = parent<0 ? doc.nodes[0].children : (doc.nodes[boneNodes[parent]].children ||= []);
    children.push(boneNodes[i]);
  });
  const inverse = new Float32Array(rig.bones.flatMap(b=>b.matrixWorld.clone().invert().toArray()));
  doc.skins.push({joints:boneNodes,skeleton:boneNodes[0],inverseBindMatrices:accessor(inverse,16)});
  const added = new Set();
  function add(name, geo, kind) {
    if(added.has(name)) return;
    added.add(name);
    const g = geo.clone();
    const p = g.attributes.position;
    if(geo.userData.ink) {
      const uv=new Float32Array(p.count*2);
      geo.userData.ink.forEach((pair,i)=>{
        uv[i*2]=pair[0]/256;
        uv[i*2+1]=pair[1]/256;
      });
      g.setAttribute('_ink',new THREE.BufferAttribute(uv,2));
    }
    // Refine garment folds, cheekbones and hair surfaces without moving the joints.
    for (let i=0;i<p.count;i++) {
      let x=p.getX(i), y=p.getY(i), z=p.getZ(i);
      // Clear the hips in the relaxed pose. Apply the same lateral adjustment
      // to sleeve and skin vertices without changing hand attachment bones.
      if((kind==='skin'||kind==='clothes') && type!=='man') {
        const index=g.attributes.skinIndex.getX(i);
        if(index>=3 && index<=8) {
          const reach=THREE.MathUtils.clamp((.22-y)/.25,0,1);
          x+=Math.sign(x)*reach*(type==='woman' ? .038 : .017);
        }
      }
      if(kind==='skin' && y>.55 && z<-.02){
        const headY=(y-.57)/S.headScale;
        x *= 1-.045*Math.exp(-(((headY-.018)/.032)**2));
        z -= .0025*Math.exp(-(((headY-.123)/.012)**2))*Math.exp(-(((Math.abs(x)-.035)/.026)**2));
      }
      if(kind==='clothes'){
        const a=Math.exp(-(((y-.065)/.085)**2))+.75*Math.exp(-(((y+.43)/.070)**2));
        z += .0034*a*Math.sin(y*102+Math.sin(x*26)*2)*Math.sign(z);
      }
      if(kind==='hair'){
        const a=Math.atan2(x,-z);
        const ripple=.0012*Math.sin(a*32+y*90);
        x += Math.sin(a)*ripple; z -= Math.cos(a)*ripple;
      }
      p.setXYZ(i,x,y,z);
    }
    g.computeVertexNormals();
    const attrs={};
    for(const [key,semantic] of Object.entries({position:'POSITION',normal:'NORMAL',uv:'TEXCOORD_0',_ink:'_INK',color:'COLOR_0',skinIndex:'JOINTS_0',skinWeight:'WEIGHTS_0'})){
      const a=g.attributes[key];
      if(a) attrs[semantic]=accessor(a.array,a.itemSize,34962);
    }
    const mesh=doc.meshes.push({name,primitives:[{attributes:attrs,indices:accessor(g.index.array,1,34963),material:0}]})-1;
    const node=doc.nodes.push({name,mesh,...(g.attributes.skinIndex?{skin:0}:{})})-1;
    doc.nodes[0].children.push(node);
  }
  const fitted=fitBody(api,S,lod);
  add('street_body',fitted.body,'body');
  add('street_outfit',fitted.outfit,'outfit');
  add('street_shoes',fitted.shoes,'shoe');
  for(const top of tops) for(const bottom of bottoms){
    for(const shoe of ['sneakers','sandals']){
      const cover=api.resolveCoverage(top,bottom,shoe);
      const key=['skin',cover.armFrom,cover.legFrom,cover.barefoot].join('_');
      if(added.has(key)) continue;
      const skin=api.buildBodySkin(S,P,cover,lod,fitted.skin);
      if(cover.barefoot) api.buildBareFoot(skin,S,lod);
      add(key,skin.build(),'skin');
    }
    const cover=api.resolveCoverage(top,bottom,'sneakers');
    add(['clothes',top,bottom].join('_'),api.buildClothing(S,P,{topStyle:top,bottomStyle:bottom,cover,...neutral},lod).build(),'clothes');
  }
  for(const shoe of shoes) add('shoe_'+shoe,api.buildShoes(S,{shoeStyle:shoe,shoeC:white,soleC:white},lod).build(),'shoe');
  for(const h of hairstyles) add('hair_'+h,api.getHairGeo(h,S,0xffffff,0xffffff,lod),'hair');
  for (const hat of ['cap','beanie','fedora','police_hat']) {
    const acc=api.buildHatAcc(hat,S,0xffffff,0xffffff);
    if (S.headScale!==1) acc.mapVerts(0,acc.count,(x,y,z)=>[x*S.headScale,y*S.headScale,z*S.headScale]);
    add('hat_'+hat,acc.build(),'accessory');
  }
  for (const glasses of ['glasses','sunglasses']) {
    const group=api.buildGlassesMeshNew(glasses,S);
    group.children.forEach((mesh,i)=>add('glasses_'+glasses+'_'+i,mesh.geometry,'accessory'));
  }
  add('backpack',api.buildBackpackMesh(S,P,0xffffff,type==='kid').build(),'accessory');
  doc.buffers[0].byteLength=size;
  const json=Buffer.from(JSON.stringify(doc));
  const jsonPad=Buffer.alloc((4-json.length%4)%4,0x20);
  const header=Buffer.alloc(20);header.write('glTF');header.writeUInt32LE(2,4);
  header.writeUInt32LE(20+json.length+jsonPad.length+8+size,8);
  header.writeUInt32LE(json.length+jsonPad.length,12);header.write('JSON',16);
  const binHeader=Buffer.alloc(8);binHeader.writeUInt32LE(size);binHeader.write('BIN\0',4);
  const file='assets/models/characters/'+type+'-'+lod+'.glb';
  fs.writeFileSync(file,Buffer.concat([header,json,jsonPad,binHeader,...chunks]));
  console.log(file,Math.round(size/1024)+' KB');
}
fs.mkdirSync('assets/models/characters',{recursive:true});
for(const [type,shape] of Object.entries({man:{gender:'male',build:'athletic'},woman:{gender:'female',build:'average'},kid:{gender:'male',build:'average'}})){
  for(const lod of ['high','medium','low']) exportLibrary(type,lod,shape);
}
