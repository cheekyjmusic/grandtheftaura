import {registerHooks} from 'node:module';
import assert from 'node:assert/strict';
registerHooks({resolve(id,ctx,next) {
  return id==='three' ? {shortCircuit:true,url:new URL('../vendor/webgpu/three.webgpu.js',import.meta.url).href} : next(id,ctx);
}});
const T = await import('three');
const {batchVisibleInstances} = await import('../js/visibleInstances.js');
const group = new T.Group(), material = new T.MeshStandardMaterial(), geometry = new T.BoxGeometry();
group._batchCache = {};
function make(x) {
  const m = new T.InstancedMesh(geometry, material, 2);
  m.setMatrixAt(0,new T.Matrix4().makeTranslation(x,0,0));
  group.add(m);
  return m;
}
const a=make(11), b=make(22), c=make(33);
function view(...objects) {
  const draws = objects.map(object=>({object,geometry,material}));
  batchVisibleInstances(draws);
  return draws.map(d=>d.object);
}
let [mesh] = view(a,b);
assert.equal(mesh.count,4);
assert.equal(mesh.instanceMatrix.array[44],22);
const version=mesh.instanceMatrix.version;
assert.deepEqual(view(a,b),[mesh]);
assert.equal(mesh.instanceMatrix.version,version);
a.count=1;
assert.equal(view(a,c)[0].instanceMatrix.array[28],33);
assert.equal(mesh.count,3);
c.setMatrixAt(0,new T.Matrix4().makeTranslation(44,0,0));
c.instanceMatrix.needsUpdate=true;
assert.equal(view(a,c)[0].instanceMatrix.array[28],44);
c.receiveShadow=true;
assert.deepEqual(view(a,c),[a,c]);
b.matrixWorld.makeTranslation(1,0,0);
assert.equal(view(a,b)[0].instanceMatrix.array[28],23);
b.matrixWorld.makeRotationY(.3);
assert.deepEqual(view(a,b),[a,b]);
assert.equal(a.instanceMatrix.array[3],0);
console.log('Instance submission, view changes, edits and exclusions passed');
geometry.userData.solidUnitBox = true;
const camera = new T.PerspectiveCamera(60,1,.1,1300);
const city = new T.InstancedMesh(geometry,material,64);
group.add(city);
for (let i=0;i<64;i++) city.setMatrixAt(i,new T.Matrix4().makeTranslation(i<32 ? 0 : 250,0,-50));
function render() {
  camera.updateMatrixWorld();
  const draws=[{object:city,geometry,material}];
  batchVisibleInstances(draws,camera);
  return draws[0]?.object;
}
const visible=render();
assert.equal(visible.count,32);
const v=visible.instanceMatrix.version;
assert.equal(render().instanceMatrix.version,v);
city.matrixWorld.makeTranslation(-250,0,0);
assert.equal(render().count,32);
assert.equal(visible.instanceMatrix.array[12],0);
city.matrixWorld.makeTranslation(-500,0,0);
assert.equal(render(),undefined);
camera.position.x=-500;
assert.equal(render().count,32);
assert.equal(visible.instanceMatrix.array[12],-500);
city.matrixWorld.identity();
camera.position.x=0;
assert.equal(render().count,32);
assert.equal(city.count,64);
console.log('Per-instance frustum culling, translation and camera changes passed');
