import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';

registerHooks({
  resolve(id, ctx, next) {
    return id === 'three' ? {shortCircuit:true,url:new URL('../vendor/three.module.js',import.meta.url).href} : next(id,ctx);
  }
});
const THREE = await import('three');
const {treeParts,disposeTrees} = await import('../js/worldObjects/trees.js');
const {buildTreeGeometry} = await import('../js/worldObjects/treeGeometry.js');

// Only geometry and terrain fitting are tested here. Canvas rendering is a browser check.
const blank = (w,h) => ({data:new Uint8ClampedArray(w*h*4)});
globalThis.document = {createElement:()=>({getContext:()=>new Proxy({
  createImageData:blank, getImageData:(_,__,w,h)=>blank(w,h)
}, {get:(o,k)=>o[k] ?? (()=>{})})})};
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
disposeTrees();
