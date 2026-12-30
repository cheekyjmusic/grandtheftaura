import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
registerHooks({resolve(id,ctx,next) {
  return id==='three' ? {shortCircuit:true,url:new URL('../vendor/three.module.js',import.meta.url).href} : next(id,ctx);
}});
const T = await import('three');
const {getRenderDistance, getCurrentEffectiveRD, setRenderDistance, updateRenderDistanceUniform} = await import('../js/renderDistance.js');
assert.equal(getRenderDistance(),1200);
assert.equal(updateRenderDistanceUniform({menu:true}),270);
assert.equal(updateRenderDistanceUniform(),1200);
assert.equal(getCurrentEffectiveRD(),1200);
setRenderDistance(750);
assert.equal(updateRenderDistanceUniform(),750);
setRenderDistance(1200);
assert.equal(updateRenderDistanceUniform(),1200);
const prefs = (await import('../js/prefs.js')).loadPrefs();
assert.equal(prefs.renderDistance,1200);
assert.equal(prefs.graphics,'high');
const {filterViewDraws,initOcclusion} = await import('../js/occlusion.js');
const camera = new T.PerspectiveCamera();
const mat = new T.MeshBasicMaterial();
const box = new T.BoxGeometry();
box.computeBoundingBox();
box.userData.solidUnitBox=true;
const ball = new T.SphereGeometry();
ball.computeBoundingSphere();
const scene = [];
for(let i=0;i<5000;i++) {
  const geometry = i<8 ? box : ball;
  const object = new T.Mesh(geometry,mat);
  if(i<8) object.matrixWorld.makeScale(4,6,.5).setPosition((i-4)*3,0,-12);
  else object.matrixWorld.setPosition((i*53)%1200-600,i%109-15,-(i*13)%1199);
  if(i>=8 && i%3===0) object._batchBox=box.boundingBox;
  if(i%19===0 && i>=8) object.frustumCulled=false;
  scene.push({object,geometry,material:mat});
}
function run(filter) {
  const draws={opaque:scene.slice(),transparent:[],transmissive:[]};
  filter(camera,draws);
  return draws.opaque;
}
const expected=run(filterViewDraws);
assert(expected.length>8 && expected.length<scene.length);
assert(expected.includes(scene[19]));
assert(!expected.includes(scene[600]));
function bench(filter) {
  const times=[];
  for(let i=0;i<250;i++) {
    const t=performance.now();
    run(filter);
    if(i>=50) times.push(performance.now()-t);
  }
  times.sort((a,b)=>a-b);
  return {median:times[100],p95:times[189]};
}
if(process.argv[2]) {
  const old=await import(process.argv[2]);
  assert.deepEqual(run(old.filterViewDraws).map(o=>o.object.id),expected.map(o=>o.object.id));
  console.log('baseline ms',bench(old.filterViewDraws));
}
console.log('JS ms',bench(filterViewDraws));
assert(await initOcclusion(readFileSync(new URL('../js/occlusion.wasm',import.meta.url))));
assert.deepEqual(run(filterViewDraws).map(o=>o.object.id),expected.map(o=>o.object.id));
console.log('Wasm ms',bench(filterViewDraws));
