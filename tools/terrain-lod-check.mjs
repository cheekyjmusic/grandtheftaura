import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
registerHooks({resolve(id,ctx,next) {
  return id==='three' ? {shortCircuit:true,url:new URL('../vendor/three.module.js',import.meta.url).href} : next(id,ctx);
}});
const T = await import('three');
const {prepareTerrainLod} = await import('../js/terrainLod.js');
const camera = new T.PerspectiveCamera();
for (const [sx,sz] of [[64,64],[64,128],[128,128]]) {
  const g = new T.PlaneGeometry(300,300,sx,sz).rotateX(-Math.PI/2);
  const pos = g.attributes.position;
  for(let i=0;i<pos.count;i++) if(i%31===0) pos.setY(i,4);
  const mesh = new T.Mesh(g);
  const full = g.index;
  prepareTerrainLod(mesh,sx,sz);
  function draw(distance) {
    camera.position.z=distance;
    camera.updateMatrixWorld();
    mesh.onBeforeRender(null,null,camera,g);
    const index=g.index;
    mesh.onAfterRender(null,null,camera,g);
    assert.equal(g.index,full);
    return index;
  }
  assert.equal(draw(25),full);
  const far=draw(600);
  assert(far.count<full.count*.55);
  const edges=new Map();
  let area=0;
  for(let i=0;i<far.count;i+=3) {
    const a=far.getX(i),b=far.getX(i+1),c=far.getX(i+2);
    const signed=(pos.getZ(b)-pos.getZ(a))*(pos.getX(c)-pos.getX(a))-
      (pos.getZ(c)-pos.getZ(a))*(pos.getX(b)-pos.getX(a));
    assert(signed>0);
    area+=signed/2;
    for(const [u,v] of [[a,b],[b,c],[c,a]]) {
      if(!edges.delete(v*pos.count+u)) edges.set(u*pos.count+v,[u,v]);
    }
  }
  assert.equal(area,90000);
  assert.equal(edges.size,2*(sx+sz));
  for(const [u,v] of edges.values()) assert([1,sx+1].includes(Math.abs(u-v)));
  pos.needsUpdate=true;
  assert.equal(draw(600),full);
}
console.log('Terrain coverage, seams, winding, range and editing passed');
