// Broken-glass visuals: teeth left in the frame, falling fragments and cracks.
import * as THREE from 'three';
import { GPU, TSL } from './gpu.js';

const V = () => new THREE.Vector3();
const shardMat = (color, opacity) => new THREE.MeshStandardMaterial({ color, roughness: .06,
  metalness: .6, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
const cityMat = shardMat(0xbfe3ec, .72), carMat = shardMat(0x35515a, .85);

// Jagged triangles at both ends of every frame edge, so they gather in the corners.
function teeth(edges, center, size, out) {
  const rnd = () => .5 + Math.random();
  for (const [a,b] of edges) {
    const len = a.distanceTo(b);
    for (const [from,to] of [[a,b],[b,a]]) {
      const along = from.clone().lerp(to, Math.min(.5, size*rnd()/len));
      const mid = from.clone().lerp(along, .45);
      const reach = Math.min(.4, size*.8*rnd()/(from.distanceTo(center)||1));
      const tip = from.clone().lerp(center, reach);
      const notch = mid.clone().lerp(center, reach*.25);
      for (const q of [from,notch,tip, from,along,notch]) out.push(q.x,q.y,q.z);
    }
  }
  return out;
}
const loop = q => q.map((a,i) => [a, q[(i+1)%q.length]]);
const average = list => list.reduce((s,v) => s.add(v), V()).divideScalar(list.length);

// All static-world remnants share one ring buffer: a single draw call.
const CAP = 18000, data = new Float32Array(CAP*3);
const pool = new THREE.BufferGeometry();
const attr = new THREE.BufferAttribute(data,3).setUsage(THREE.DynamicDrawUsage);
pool.setAttribute('position', attr);
pool.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(CAP*3).map((_,i) => i%3===2 ? 1 : 0),3));
pool.setDrawRange(0,0);
const poolMesh = new THREE.Mesh(pool, cityMat);
poolMesh.frustumCulled = false;
let head = 0, used = 0;

export function worldShards(quad) {
  const out = teeth(loop(quad), average(quad), .26, []);
  if (head + out.length/3 > CAP) head = 0;
  data.set(out, head*3);
  head += out.length/3;
  used = Math.max(used, head);
  pool.setDrawRange(0, used);
  attr.needsUpdate = true;
  poolMesh.visible = true;
}

// Vehicle remnants follow the car (and its doors): find the pane's open edges.
export function shardMeshFor(mesh, range) {
  const { position } = mesh.geometry.attributes, index = mesh.geometry.index;
  const start = range?.start ?? 0, count = range?.count ?? (index ?? position).count;
  const edges = new Map(), points = [];
  for (let i=start; i<start+count; i+=3) {
    const t = [0,1,2].map(k => V().fromBufferAttribute(position, index ? index.getX(i+k) : i+k));
    points.push(...t);
    for (const [a,b] of loop(t)) {
      const id = [a,b].map(v => v.toArray().map(n => Math.round(n*500)).join()).sort().join('|');
      edges.set(id, edges.has(id) ? null : [a,b]);
    }
  }
  const open = [...edges.values()].filter(Boolean);
  if (!open.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(teeth(open, average(points), .09, []),3));
  geo.computeVertexNormals();
  const shards = new THREE.Mesh(geo, carMat);
  shards.userData.interior = true; // ignored by bullet-mark raycasts
  shards.position.copy(mesh.position);
  shards.quaternion.copy(mesh.quaternion);
  shards.scale.copy(mesh.scale);
  mesh.parent?.add(shards);
  burst(points.map(v => v.clone().applyMatrix4(mesh.matrixWorld)), 14);
  return shards;
}

// Falling fragments are animated entirely on the GPU (WebGPU only).
const FALL = 512;
let falling, origins, velocities, next = 0;
if (GPU) {
  const { positionGeometry, instancedBufferAttribute, uniform, vec3, float } = TSL;
  origins = new THREE.InstancedBufferAttribute(new Float32Array(FALL*4).fill(-1e4),4);
  velocities = new THREE.InstancedBufferAttribute(new Float32Array(FALL*3),3);
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.Float32BufferAttribute([-.05,-.03,0, .06,-.02,0, 0,.07,0],3));
  tri.setAttribute('normal', new THREE.Float32BufferAttribute([0,0,1, 0,0,1, 0,0,1],3));
  const mat = new THREE.MeshBasicNodeMaterial({ color: 0xcdeef5, transparent: true, opacity: .75,
    depthWrite: false, side: THREE.DoubleSide });
  const o = instancedBufferAttribute(origins,'vec4'), v = instancedBufferAttribute(velocities,'vec3');
  const t = uniform(0).onRenderUpdate(() => performance.now()/1000).sub(o.w).max(0);
  const angle = t.mul(v.x.mul(9).add(7)), c = angle.cos(), s = angle.sin(), p = positionGeometry;
  const spun = vec3(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)).mul(c), p.y.mul(s));
  mat.positionNode = spun.mul(float(1).sub(t.div(1.5)).max(0))
    .add(o.xyz).add(v.mul(t)).add(vec3(0, t.mul(t).mul(-4.9), 0));
  falling = new THREE.InstancedMesh(tri, mat, FALL);
  falling.frustumCulled = false;
}

export function burst(points, amount) {
  if (!falling) return;
  for (let i=0; i<amount; i++) {
    const a = points[Math.random()*points.length|0], b = points[Math.random()*points.length|0];
    const k = Math.random();
    origins.setXYZW(next, a.x+(b.x-a.x)*k, a.y+(b.y-a.y)*k, a.z+(b.z-a.z)*k, performance.now()/1000);
    velocities.setXYZ(next, (Math.random()-.5)*2.4, Math.random()*1.4, (Math.random()-.5)*2.4);
    next = (next+1)%FALL;
  }
  origins.needsUpdate = velocities.needsUpdate = true;
}

export function resetShards(root) {
  head = used = 0;
  pool.setDrawRange(0,0);
  poolMesh.visible = false;
  root.attach(poolMesh);
  if (falling) root.attach(falling);
}

// Spider-web fracture: crushed core, forked radial splits and broken rings.
let crackMat;
const crackGeo = new THREE.PlaneGeometry(.7,.7);
function crackTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const g = canvas.getContext('2d'), rays = [];
  const line = (pts, width, alpha) => {
    g.lineWidth = width;
    g.strokeStyle = `rgba(235,250,255,${alpha})`;
    g.beginPath();
    pts.forEach(([x,y],i) => i ? g.lineTo(x,y) : g.moveTo(x,y));
    g.stroke();
  };
  const polar = (a,r) => [256+Math.cos(a)*r, 256+Math.sin(a)*r];
  for (let i=0; i<15; i++) {
    let a = i/15*Math.PI*2 + Math.random()*.25;
    const length = 130 + Math.random()*120, ray = [];
    for (let s=0; s<=7; s++) { ray.push(polar(a, length*s/7)); a += (Math.random()-.5)*.13; }
    rays.push(ray);
    for (let s=0; s<7; s++) line(ray.slice(s,s+2), 3.2*(1-s/8), .95-s*.08);
    if (i%3===0) line([ray[3], polar(a+.3, length*.75)], 1.2, .6);
  }
  for (const s of [1,2,3,5]) rays.forEach((ray,i) => {
    if (Math.random() < (s<4 ? .85 : .4)) line([ray[s], rays[(i+1)%rays.length][s]], 1.4, .65);
  });
  for (let i=0; i<130; i++) {
    const a = Math.random()*7, r = Math.random()**2*46;
    line([polar(a,r), polar(a+.4,r+3+Math.random()*12)], 1.3, .75);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

export function crackMesh(hit, normal) {
  crackMat ??= new THREE.MeshBasicMaterial({ map: crackTexture(), transparent: true, depthWrite: false,
    side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });
  const mesh = new THREE.Mesh(crackGeo, crackMat);
  mesh.position.copy(hit).addScaledVector(normal,.008);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1), normal);
  mesh.rotateZ(Math.random()*7);
  mesh.userData.interior = true;
  mesh.renderOrder = 10;
  return mesh;
}
