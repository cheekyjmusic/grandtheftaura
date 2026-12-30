import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';

// Exercise the actual world batches and both vendored Three scene graphs,
// without a canvas or GPU. This counts geometry submissions, not frame rate.
const gpu = process.argv.includes('--webgpu');
const build = gpu ? 'webgpu/three.webgpu.js' : 'three.module.js';
const stubs = {
  'engine.js': "import {Group} from 'three'; export const worldRoot=new Group(),makeMat=()=>{}",
  'assets.js': "import {Texture} from 'three'; export const loadTexture=()=>new Texture(),onTextureUpgrade=()=>{},syncBrightnessBump=()=>{}",
  'levelData.js': 'export const colorToHex=n=>n,terrainHeightOffset=()=>0',
  'weather.js': 'export const applyWetnessShader=()=>{}',
  'doors.js': 'export const registerDoors=()=>{},resetDoors=()=>{}'
};
registerHooks({
  resolve(id,ctx,next) {
    return id==='three' ? {shortCircuit:true,url:new URL('../vendor/'+build,import.meta.url).href} : next(id,ctx);
  },
  load(url,ctx,next) {
    const source = stubs[url.split('/').pop()];
    return source ? {shortCircuit:true,format:'module',source} : next(url,ctx);
  }
});
const T = await import('three');
const {beginBuild,inst,flushWorld,UNIT_BOX} = await import('../js/worldkit.js');
const {treeParts,setTreeBark,disposeTrees} = await import('../js/worldObjects/trees.js');
const {blastTrees,updateTreeDamage} = await import('../js/worldObjects/treeDamage.js');
const {installDetailCull,updateDetailCull,setCullMaxDist,beginWorldView,endWorldView,trimBoxDraws} = await import('../js/perfCull.js');
const root = new T.Group(), camera = new T.PerspectiveCamera(65,16/9,.1,2000);
if (gpu) {
  camera.coordinateSystem = T.WebGPUCoordinateSystem;
  camera.updateProjectionMatrix();
}
const frustum = new T.Frustum();
const ground = () => 0;
beginBuild();
setTreeBark(new T.Texture(),new T.Texture());
let count=0;
for (let x=-480;x<480;x+=12) for (let z=-300;z<300;z+=12) {
  const id = count%6;
  const parts = treeParts(id,1.2,1.4,ground,id===1,id===2 && x<0);
  for (const p of parts) {
    const far = p.geometry.farTree;
    assert(far.index.count < p.geometry.distant.index.count);
    inst(p.geometry,p.m,x,0,z,...p.s,0,count*.73,0,p);
  }
  count++;
}
flushWorld(root);
const all = root.children;
const stands = all.filter(g => g._batchCache?.treeRangeSq);
const pool = root._treeBatches.group;
assert(!pool.visible);
for (const draw of pool.children) {
  const g = draw.geometry;
  assert(g.index.array.every(i=>i<g.attributes.position.count));
  for(const attr of Object.values(g.attributes)) assert(attr.array.every(Number.isFinite));
  if (g.crownMap) {
    assert.equal(draw.material.map,g.crownMap);
    assert.equal(g.index.count,18);
    const {data,width,height} = g.crownMap.image;
    const coverage=[0,0,0,0];
    for(let i=3; i<data.length; i+=4) {
      if(data[i]) coverage[Math.floor(i/width)%4]++;
    }
    for(const n of coverage.slice(0,3)) {
      const fraction=n/(height*width/4);
      assert(fraction>.15 && fraction<.60,'empty or opaque crown projection');
    }
    assert.equal(coverage[3],0);
  }
}
if (gpu) assert(pool.children.some(mesh=>mesh.geometry.crownMap));
installDetailCull(null);
setCullMaxDist(1200);

function draw(x,y,z,shadow=null) {
  camera.position.set(x,y,z);
  camera.up.set(0,0,-1);
  camera.lookAt(x,0,z);
  updateDetailCull(camera);
  beginWorldView(root,camera,shadow);
  try {
    root.updateMatrixWorld(true);
    frustum.setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),
      camera.coordinateSystem);
    let calls=0,triangles=0,instances=0,near=0;
    root.traverseVisible(o=>{
      if(!o.isMesh || !frustum.intersectsObject(o)) return;
      calls++;
      triangles+=o.geometry.index.count/3*o.count;
      instances+=o.count;
      if(o.geometry===o.nearGeometry) near++;
    });
    return {calls,triangles,instances,near};
  } finally {
    endWorldView(root);
    assert.equal(root.children,all);
    assert(!pool.visible);
  }
}
const flight = draw(0,700,0);
assert.equal(flight.instances,count*2);
assert.equal(flight.near,0);
// Original horizontal-only switch in the same fully visible patch.
let calls = 0, triangles = 0;
for (const g of stands) for (const o of g.children) {
  const b = o._batchBox;
  const dx = Math.max(b.min.x,0,-b.max.x), dz = Math.max(b.min.z,0,-b.max.z);
  const lod = dx*dx + dz*dz < 52**2 ? o.nearGeometry : o.nearGeometry.distant;
  calls++;
  triangles+=lod.index.count/3*o.count;
}
assert(flight.calls < calls/50);
assert(flight.triangles < triangles/2);
const versions = () => pool.children.map(o=>o.instanceMatrix.version);
const first = versions();
assert.deepEqual(draw(0,700,0),flight);
assert.deepEqual(versions(),first,'stable view should not upload again');
console.log({build,trees:count,previous:{calls,triangles},flight});

assert(draw(0,20,0).near>0);
const lowPass = draw(0,120,0);
assert.equal(lowPass.near,0);
assert(lowPass.calls<=flight.calls*2 && lowPass.instances>0);
assert.equal(draw(2600,700,0).instances,0);
const sun = new T.DirectionalLight();
sun.position.set(10,60,10);
sun.shadow.camera.far=120;
sun.shadow.camera.updateProjectionMatrix();
assert(draw(0,700,0,sun).calls>flight.calls,'shadow region keeps local casters');
if (gpu) {
  const {installGPUHooks} = await import('../js/gpu.js');
  const renderer = new T.WebGPURenderer({canvas:{width:64,height:64}});
  renderer.hasFeature = () => false;
  renderer.hasCompatibility = () => true;
  renderer._bindings = {getSharedBindGroup:group=>group};
  installGPUHooks(renderer,sun);
  const scene = new T.Scene(), lightsNode = renderer.lighting.createNode([sun]);
  const built = new Set();
  for (const mesh of pool.children) {
    const material = mesh.material;
    if (built.has(material)) continue;
    built.add(material);
    const b = new T.WGSLNodeBuilder(mesh,renderer);
    Object.assign(b,{scene,camera,material,lightsNode});
    b.context.material = material;
    b.build();
    assert.doesNotMatch(b.vertexShader+b.fragmentShader,/NaN|undefined/);
    assert.match(b.vertexShader,/vInstanceColor/);
  }
}
for (const x of [-800,800,460,-410,0]) {
  draw(x,700,0);
  for (const o of pool.children) {
    let i=0;
    for (const stand of stands) for (const source of stand.children) {
      if(source._farTrees.mesh!==o || !frustum.intersectsBox(source._batchBox)) continue;
      for (const attr of ['instanceMatrix','instanceColor']) {
        const a=source[attr].array, start=i*source[attr].itemSize;
        assert.deepEqual(o[attr].array.subarray(start,start+a.length),a);
      }
      i+=source.count;
    }
    assert.equal(o.count,i);
  }
}
blastTrees(new T.Vector3(0,0,0),1,[],()=>{});
updateTreeDamage(4);
draw(0,700,0);
let fallen=0;
for (const o of pool.children) for(let i=0;i<o.count;i++) {
  const m=new T.Matrix4();
  o.getMatrixAt(i,m);
  if(m.elements[12] || m.elements[14]) continue;
  assert(Math.abs(m.elements[5])<.2);
  assert(o.geometry.attributes.rootSeat ? o.instanceColor.getZ(i)<0 : o.instanceColor.getX(i)<.1);
  fallen++;
}
assert.equal(fallen,2);
pool.removeFromParent();
assert.equal(root._treeBatches,undefined);
disposeTrees();
if (gpu) {
  const boxes = new T.Group(), material = new T.MeshStandardMaterial();
  beginBuild();
  for(let i=0;i<12;i++) {
    const width = i%3===0 ? 20 : .1;
    inst(UNIT_BOX,material,i,0,1,width,width,width);
  }
  flushWorld(boxes);
  const object=boxes.children[0].children[0];
  const draws=[{object}];
  function boxCount(height) {
    camera.position.set(0,height,0);
    updateDetailCull(camera);
    beginWorldView(boxes,camera);
    trimBoxDraws(draws);
    const n=object.count;
    endWorldView(boxes);
    assert.equal(object.count,12);
    return n;
  }
  assert.equal(boxCount(30),12);
  assert.equal(boxCount(500),4);
  const matrix = new T.Matrix4();
  for(let i=0;i<4;i++) {
    object.getMatrixAt(i,matrix);
    assert.equal(matrix.elements[0],20);
  }
  object.instanceMatrix.needsUpdate=true;
  assert.equal(boxCount(500),12);
}
console.log('Tree LOD, visibility, buffer reuse, shadow casters and damage passed');
