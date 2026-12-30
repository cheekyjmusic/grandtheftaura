import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
registerHooks({ resolve(id, ctx, next) {
  if (id !== 'three') return next(id, ctx);
  return { shortCircuit:true, url:new URL('../vendor/webgpu/three.webgpu.js',import.meta.url).href };
}});
const T = await import('three');
const { installCityLighting } = await import('../js/gpuLighting.js');
const { installGPUHooks, addMaterialEffect } = await import('../js/gpu.js');
const { installAirFog } = await import('../js/gpuFog.js');
const { wetSurface } = await import('../js/gpuWorld/wet.js');
const r = new T.WebGPURenderer({canvas:{width:64,height:64}});
r.hasFeature = () => false;
r._bindings = {getSharedBindGroup: group => group};
const scene = new T.Scene(), camera = new T.PerspectiveCamera(60,1,.1,100);
camera.coordinateSystem = T.WebGPUCoordinateSystem;
camera.updateProjectionMatrix();
const sun = new T.DirectionalLight();
installGPUHooks(r,sun);
sun.castShadow = true;
r.shadowMap.enabled = true;
r.shadowMap.type = T.PCFShadowMap;
r.hasCompatibility = () => true;
installCityLighting(r);
installAirFog(scene);
const lights = [[0,0,-5,1],[4,0,-5,2],[40,0,-5,1],[0,0,8,1],[0,0,5,0]].map(([x,y,z,d])=>{
  const l = new T.PointLight(0xffffff,1,d);
  l.position.set(x,y,z);
  l.updateMatrixWorld();
  return l;
});
lights[1].userData.downlight = true;
const node = r.lighting.createNode([sun,...lights]);
node.pool.update({camera});
assert.equal(node.pool.count.value,3);
assert.equal(node.pool.positions[1].x,4);
assert.equal(node.pool.colors[1].w,-2);
assert.equal(node.pool.colors[0].w,2);
assert.equal(node.pool.positions[2].w,0);

// Test both words of the view-space light masks, including the sign bits,
// the open-ended edge bins and a light without a finite cutoff.
const city = Array.from({length:65}, (_,i) => {
  const light = new T.PointLight(0xffdaa6, 54, i === 1 ? 0 : 15);
  const z = 10 + i * 7;
  light.position.set(z * .44 * (i % 2 ? 1 : -1), 4, -z);
  light.updateMatrixWorld();
  return light;
});
const view = new T.PerspectiveCamera(65, 1.6, .1, 1200);
const grid = r.lighting.createNode(city);
assert.deepEqual(grid.getBuiltinLights(), [city[64]]);
const {pool} = grid;
pool.update({camera:view});
assert.equal(pool.count.value,64);
function candidate(i,x,z) {
  const bin = v => Math.max(0,Math.min(63,Math.floor(v))) * 4 + (i >>> 5);
  const mask = pool.bins.value;
  return -z < pool.maxDepth.value &&
    !!(mask[bin(x/4 + 32)] & mask[bin(-z/4) + 2] & (1 << (i & 31)));
}
for (let i=0; i<64; i++) {
  const {x,z} = pool.positions[i];
  for (let j=0; j<32; j++) {
    const angle = j*Math.PI/16;
    assert(candidate(i,x+14.999*Math.cos(angle),z+14.999*Math.sin(angle)));
  }
}
assert(candidate(1,650,-1199));
assert(!candidate(0,650,-1199));
assert(!candidate(4,40,-38));
for (const lamp of city) lamp.intensity = 0;
pool.update({camera:view});
assert.equal(pool.maxDepth.value,0);
assert(!pool.bins.value.some(Boolean));
const weather = {uPuddleSkyCol:{value:new T.Color()},uIndoorBounds:{value:new T.Vector4()}};
for(const k of ['uWetness','uPuddleLevel','uTime','uRainIntensity','uSnowAccumulation','uIndoors']) weather[k]={value:.3};
const material = new T.MeshStandardMaterial();
addMaterialEffect(material,m=>wetSurface(m,weather,{darken:.4,wetRough:.1,puddleScale:1}),'wet:test');
const mesh = new T.Mesh(new T.BoxGeometry(),material);
mesh.receiveShadow=true;
const b = new T.WGSLNodeBuilder(mesh,r);
Object.assign(b,{scene,camera,material,lightsNode:node,fogNode:scene.fogNode});
b.context.material=material;
b.build();
assert.match(b.fragmentShader,/soakedSurface/);
assert.match(b.fragmentShader,/countTrailingZeros/);
assert.doesNotMatch(b.fragmentShader,/NaN|undefined/);
assert.equal(b.observer.hasNode,false);
assert.equal(b.fragmentShader.match(/textureSampleCompare/g)?.length,1);

// Custom texture bindings that are invisible to the built-in observer
// must still refresh when a placeholder is swapped for a full-size image.
const custom = new T.MeshStandardMaterial();
addMaterialEffect(custom, () => {}, 'terrain');
const converted = r.library.fromMaterial(custom);
assert.equal(converted.setupObserver(b).hasNode,true);
console.log('City light culling, material refresh, wet surface and shadow WGSL passed');
