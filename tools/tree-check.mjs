import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';

registerHooks({
  resolve(id, ctx, next) {
    return id === 'three' ? {shortCircuit:true,url:new URL('../vendor/three.module.js',import.meta.url).href} : next(id,ctx);
  }
});
const THREE = await import('three');
const {treeParts,disposeTrees,setTreeBark} = await import('../js/worldObjects/trees.js');
const {buildTreeGeometry} = await import('../js/worldObjects/treeGeometry.js');

// Only geometry and terrain fitting are tested here. Canvas rendering is a browser check.
const blank = (w,h) => ({data:new Uint8ClampedArray(w*h*4)});
globalThis.document = {createElement:()=>({getContext:()=>new Proxy({
  createImageData:blank, getImageData:(_,__,w,h)=>blank(w,h)
}, {get:(o,k)=>o[k] ?? (()=>{})})})};
const bark = new THREE.Texture();
bark.colorSpace=THREE.SRGBColorSpace;
setTreeBark(bark,new THREE.Texture());
const height = (x,z)=>.47*x-.36*z;
for(let id=0;id<4;id++){
  const parts=treeParts(id,1,1,height);
  const [wood,leaf]=parts;
  const {roots}=buildTreeGeometry(id);
  assert.equal(parts.length,2);
  assert.equal(roots.length,5);
  assert.equal(leaf.recv,false);
  assert.equal(leaf.cast,false);
  assert.equal(leaf.m.alphaTest,.39);
  assert.equal(leaf.m.map.colorSpace,THREE.SRGBColorSpace);
  assert(leaf.m.isMeshStandardMaterial);
  assert.equal(leaf.m.normalMap.colorSpace,THREE.NoColorSpace);
  const normals=leaf.m.normalMap.image.data;
  let left=0,right=0;
  for(let k=0;k<normals.length;k+=4){
    if(!leaf.m.map.image.data[k+3]) continue;
    if(normals[k]<100) left++;
    if(normals[k]>156) right++;
  }
  assert(left>1000 && right>1000);
  assert.equal(wood.m.map.colorSpace,THREE.SRGBColorSpace);
  assert.equal(wood.geometry,treeParts(id,2,2,height)[0].geometry);
  const triangles=parts.reduce((sum,p)=>sum+p.geometry.index.count/3,0);
  assert(triangles>=1200 && triangles<=2500);
  for(const {geometry:g} of parts){
    assert(g.distant.index.count<g.index.count);
    for(const attr of Object.values(g.attributes)) assert(attr.array.every(Number.isFinite));
    const position=g.attributes.position;
    for(let i=0;i<position.count;i++){
      assert(g.boundingSphere.containsPoint(new THREE.Vector3().fromBufferAttribute(position,i)));
    }
  }
  const mesh=new THREE.InstancedMesh(wood.geometry,wood.m,8);
  for(let i=0;i<mesh.count;i++){
    mesh.setMatrixAt(i,new THREE.Matrix4().makeRotationY(i*.73)
      .scale(new THREE.Vector3(1.4,.7+i*.27,1.4)).setPosition(i,height(i,2),2));
  }
  wood.geometry.prepareBatch(mesh);
  for(let i=0;i<mesh.count;i++){
    const matrix=new THREE.Matrix4();
    mesh.getMatrixAt(i,matrix);
    for(const [j,tip] of roots.entries()){
      const pair=mesh.instanceColor.array[3*i+(j>>1)];
      const code=j%2 ? Math.floor(pair/4096) : pair%4096;
      const p=tip.clone();
      p.y+=(code-2048)/128;
      p.applyMatrix4(matrix);
      const sink=height(p.x,p.z)-p.y;
      assert(sink>.075 && sink<.105);
    }
  }
  mesh.dispose();
  console.log({id,triangles,far:parts.reduce((sum,p)=>sum+p.geometry.distant.index.count/3,0)});
}
const {hitTree,blastTrees,updateTreeDamage,clearTreeDamage}=await import('../js/worldObjects/treeDamage.js');
clearTreeDamage();
for(const id of [4,5,0,3]){
  const parts=treeParts(id,1,1,()=>0);
  assert.equal(parts[0].m.map,bark);
  assert(parts[0].m.bumpMap && parts[0].m.bumpMap!==bark);
  const [wood,leaves]=parts.map(({geometry,m})=>{
    assert(geometry.index.count>geometry.distant.index.count);
    for(const g of [geometry,geometry.distant]){
      for(const attr of Object.values(g.attributes)) assert(attr.array.every(Number.isFinite));
      if(id>=4 && g.attributes.color) assert.equal(g.attributes.color.count,g.attributes.position.count);
    }
    const mesh=new THREE.InstancedMesh(geometry,m,3);
    for(const [i,x] of [5,-5,32].entries()) mesh.setMatrixAt(i,new THREE.Matrix4().makeTranslation(x,0,0));
    geometry.prepareBatch(mesh);
    return mesh;
  });
  const scene=new THREE.Scene(), origin=new THREE.Vector3(5,1,8), dir=new THREE.Vector3(0,0,-1);
  const boxes=[{tag:'tree',minX:4.5,maxX:5.5,minZ:-.5,maxZ:.5}];
  hitTree(origin,dir,4,scene,boxes);
  assert.equal(scene.children.length,0);
  assert.equal(hitTree(origin,dir,7.5,scene,boxes),7.5);
  assert.equal(scene.children.length,3);
  hitTree(origin,dir,9,scene,boxes);
  assert.equal(scene.children.length,3);
  updateTreeDamage(10);
  assert.equal(scene.children.length,0);
  assert(wood.instanceColor.getZ(0)<0 && wood.instanceColor.getZ(1)>=0);
  origin.set(-5,id>=4?11:4,8);
  hitTree(origin,dir,10,scene,boxes);
  assert.equal(scene.children.length,3);
  blastTrees(new THREE.Vector3(),10,boxes,b=>boxes.splice(boxes.indexOf(b),1));
  assert.equal(boxes.length,0);
  assert.equal(scene.children.length,0);
  updateTreeDamage(3);
  for(const mesh of [wood,leaves]){
    const m=new THREE.Matrix4();
    for(const [i,x] of [5,-5,32].entries()){
      mesh.getMatrixAt(i,m);
      assert.equal(m.elements[12],x);
      assert.equal(m.elements[4]===0,i===2);
      if(i!==2) assert(m.elements[4]*Math.sign(x)>.98);
    }
    mesh.dispose();
  }
  assert.equal(leaves.instanceColor.getX(2),1);
  clearTreeDamage();
}
disposeTrees();
console.log('Palm geometry, ignition, burnout, blast direction and instance isolation passed');
