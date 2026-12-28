import { registerHooks } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { Box3, Vector3 } from '../vendor/three.module.js';
registerHooks({resolve(id, context, next) {
  if (id === 'three' || id.startsWith('three/addons/')) return {shortCircuit:true, url:new URL('../vendor/' + (id === 'three' ? 'three.module.js' : id.slice(13)), import.meta.url).href};
  return next(id, context);
}, load(url, context, next) {
  if (url.endsWith("/worldObjects/foliage.js")) return { shortCircuit:true, format:"module", source:"export const plantSpray=()=>{};" };
  return next(url, context);
}});
globalThis.window = globalThis.self = globalThis;
globalThis.ProgressEvent = class {};
globalThis.fetch = async request => new Response(await readFile(new URL(request.url)));
const { interiorMesh, interiorParts, interiorPart } = await import('../js/interiorModels.js');
const files = await readdir(new URL('../assets/models/interiors/', import.meta.url));
for (const f of files) {
  const name = f.replace('.glb','');
  const mesh = interiorMesh(name);
  assert(mesh, name);
  const size = new Box3().setFromObject(mesh).getSize(new Vector3());
  assert(size.toArray().every(v=>Number.isFinite(v)&&v>0), name);
  const count = interiorParts(name).reduce((sum,p)=>sum+(p.geometry.index?.count ?? p.geometry.attributes.position.count)/3,0);
  const parts=[]; assert(interiorPart(parts,name,[0,0,0]));
  assert(parts.every(p=>p.tier==='detail' && p.geometry.userData.shared && p.m.userData.shared));
  console.log(name,size.toArray().map(v=>v.toFixed(2)).join('x'),count,'triangles');
}

const { furnishHouse } = await import('../js/worldObjects/interiors.js');
const parts = [];
parts.doors = [];
const solids = [];
furnishHouse(parts, solids, 10, 9, .62);
assert.equal(parts.filter(p=>p.m==='oakFloor' && p.recv).length,2,'Bedroom and living room planks');
assert.equal(parts.filter(p=>p.m?.texType==='tile' && p.recv).length,2,'Bathroom and kitchen tile');
for (const name of ['bed','sofa','armchair','toilet','bath_sink','kitchen_sink','sink_counter','mirror','television','fridge','stove','rug','plant']) {
  const geometries = new Set(interiorParts(name).map(p=>p.geometry));
  assert(parts.some(p=>geometries.has(p.geometry)), 'House placement: '+name);
}
assert(parts.doors.length >= 2);
assert(solids.some(s=>s.tag==='bed') && solids.some(s=>s.tag==='kitchen_counter'));
assert(parts.every(p=>p.p.every(Number.isFinite) && p.s.every(v=>Number.isFinite(v) && v>0)));
console.log('Residential prefab loaded all required models and retained furniture colliders.');

assert(interiorParts("mirror").some(part => part.material.userData.mirrorSurface === "front"), "GLB mirror glass registered for reflection");
