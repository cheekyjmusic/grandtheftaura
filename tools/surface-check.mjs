import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { readPNG } from './png.mjs';

registerHooks({
  resolve(id, ctx, next) {
    return id === 'three' ? { shortCircuit:true, url:new URL('../vendor/three.module.js',import.meta.url).href } : next(id,ctx);
  }
});
const THREE = await import('three');
const { syncSurface } = await import('../js/surfaceDetail.js');
const { chamferBox } = await import('../js/trimGeometry.js');

const dir = new URL('../assets/textures/surfaces/',import.meta.url);
const files = readdirSync(dir).filter(s=>s.endsWith('.png'));
for (const file of files) {
  const {width,height,data} = readPNG(new URL(file,dir));
  assert(width<=640 && height<=512, file);
  let min=255, max=0, tilt=0;
  for (let i=0;i<data.length;i+=4) {
    const x=data[i]/127.5-1, y=data[i+1]/127.5-1, z=data[i+2]/127.5-1;
    assert(z>0 && Math.abs(x*x+y*y+z*z-1)<.015, file);
    tilt=Math.max(tilt,x*x+y*y);
    min=Math.min(min,data[i+3]);
    max=Math.max(max,data[i+3]);
  }
  assert(max-min>8 && tilt>.0001, file+' has relief');
}

const load = (path,opts) => {
  assert.equal(opts.colorSpace,THREE.NoColorSpace);
  assert(files.includes(path.split('/').pop()),path);
  const tex = new THREE.Texture();
  tex.userData.src = path;
  return tex;
};
const m = new THREE.MeshStandardMaterial({map:new THREE.Texture()});
m.map.userData.src='assets/textures/planks.png';
const key=m.customProgramCacheKey();
for (const enabled of [true,false,true]) {
  assert.equal(syncSurface(m,enabled,load),enabled);
  const shader={...THREE.ShaderLib.standard,uniforms:{}};
  m.onBeforeCompile(shader);
  assert.equal(shader.fragmentShader.includes('finishSample.a'),enabled);
  assert.equal(shader.vertexShader.includes('vNormalMapUv = vMapUv'),enabled);
  assert.equal(key===m.customProgramCacheKey(),!enabled);
  if (enabled) assert.equal(m.normalMap.userData.src,'assets/textures/surfaces/planks.png');
  else assert.equal(m.normalMap,null);
}
const authored=new THREE.Texture();
m.normalMap=authored;
for(const enabled of [false,true]) {
  assert(!syncSurface(m,enabled,load));
  assert.equal(m.normalMap,authored);
}

const g=chamferBox(1,2,.07);
assert.equal(g.attributes.position.count,24);
assert.equal(g.index.count,44*3);
const vertex=i=>new THREE.Vector3().fromBufferAttribute(g.attributes.position,g.index.getX(i));
for(let i=0;i<g.index.count;i+=3) {
  const a=vertex(i), b=vertex(i+1), c=vertex(i+2);
  assert(b.sub(a).cross(c.sub(a)).dot(a)>0,'chamfer faces outward');
}
console.log(files.length+' packed finishes, shader tiers, authored maps and bevels passed');

// Check the silhouette mesh independently of the browser texture loader.
registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('/js/assets.js')) return {format:'module',shortCircuit:true,source:'export const loadTexture=null'};
    if (url.endsWith('/js/weather.js')) return {format:'module',shortCircuit:true,source:'export const applyWetnessShader=null'};
    return next(url,ctx);
  }
});
const {outcropGeometry}=await import('../js/rock.js');
for (const distant of [true,false]) {
  const {position,normal}=outcropGeometry(distant).attributes;
  assert.equal(position.count,3*(distant ? 36 : 144));
  const edges=new Map();
  for (let i=0; i<position.count; i++) {
    const point=j=>new THREE.Vector3().fromBufferAttribute(position,j).toArray().join(',');
    const pair=[point(i),point(i%3===2 ? i-2 : i+1)].sort().join('|');
    edges.set(pair,(edges.get(pair)||0)+1);
    assert(Math.abs(new THREE.Vector3().fromBufferAttribute(normal,i).length()-1)<.001);
  }
  for (const n of edges.values()) assert.equal(n,2,'watertight rock');
}
console.log('Rock seams, normals and triangle budgets passed');
