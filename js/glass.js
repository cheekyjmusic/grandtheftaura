import * as THREE from 'three';
import { sfx } from './audio.js';
import { worldBoxes, gameState, skyscrapers } from './state.js';
import { indexSkyline } from './towerReflections.js';
import { removeSolidBox, unindexBox } from './worldkit.js';
import { cabin } from './gpuWorld/glass.js';
import { shardMeshFor, worldShards, resetShards, burst, crackMesh } from './glassShards.js';
let vehicles = [];

const grid = new Map();
const showroomPanes = [];
const cell = n => Math.floor(n / 12);
const key = (x,z) => x * 1048576 + z;
const zero = new THREE.Matrix4().makeScale(0,0,0);
const ray = new THREE.Raycaster();
const point = new THREE.Vector3();
const end = new THREE.Vector3();
const localRay = new THREE.Ray();
let lastSound = -Infinity;

function playBreak(position) {
  const now = performance.now();
  if (!sfx.enabled || now - lastSound < 90) return;
  lastSound = now;
  sfx.playAt('glassbreak', position, 0.65);
}

// Curtain towers start with just four quads. Subdivide only a damaged
// tower, retaining its UVs (one floor and one bay per texture repeat).
function curtainFaces(mesh, centers) {
  const geo = mesh.geometry;
  const { baysX,baysZ,floors } = geo.userData.curtain;
  const { position,normal } = geo.attributes;
  const faces = [];
  for (let i=0; i<4; i++) {
    const start = new THREE.Vector3().fromBufferAttribute(position,i*4);
    const top = new THREE.Vector3().fromBufferAttribute(position,i*4+2);
    const box = new THREE.Box3().setFromPoints([start,top]).applyMatrix4(mesh.matrixWorld);
    const cols = i<2 ? baysX : baysZ;
    const axis = i<2 ? 'x' : 'z';
    const step = top.sub(start);
    step[axis] /= cols;
    step.y /= floors;
    const face = {mesh,box,axis,cols,floors,start,step,normal:new THREE.Vector3().fromBufferAttribute(normal,i*4),
      cells:new Map(), faces:[{mesh}], curtain:faces};
    faces.push(face);
    centers.set(face,face);
  }
}

function curtainCell(face,x,y) {
  const id = y*face.cols+x;
  if (!face.cells.has(id)) face.cells.set(id,{face,id,box:face.box,faces:face.faces});
  return face.cells.get(id);
}

function cutCurtain(p) {
  const {mesh,curtain} = p.face;
  const geo = mesh.geometry;
  if (!curtain.ready) {
    const positions=[], normals=[], uv=[], indices=[];
    for (const f of curtain) {
      f.offset = indices.length;
      const {cols,floors,start,step,normal} = f;
      for (let y=0; y<=Math.ceil(floors); y++) {
        const v = Math.min(y,floors);
        for (let x=0; x<=cols; x++) {
          const a = positions.length/3;
          positions.push(start.x+x*step.x,start.y+v*step.y,start.z+x*step.z);
          normals.push(normal.x,normal.y,normal.z);
          uv.push(x,v);
          if (x<cols && v<floors) indices.push(a,a+1,a+cols+2,a,a+cols+2,a+cols+1);
        }
      }
    }
    geo.dispose();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geo.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    geo.setIndex(indices);
    curtain.ready = true;
  }
  const start = p.face.offset+p.id*6;
  geo.index.array.fill(0,start,start+6);
  geo.index.needsUpdate = true;
}

// Index static instances once after batching. Paired inside/outside faces
// share damage, and city windows keep a reference to their solid collider.
export function clearWindows() {
  grid.clear();
  showroomPanes.length = 0;
  vehicles = [];
}

export function indexWindows(root, fleet) {
  clearWindows();
  indexSkyline(skyscrapers);
  vehicles = cabin.fleet = fleet;
  resetShards(root);
  const matrix = new THREE.Matrix4(), size = new THREE.Vector3();
  const centers = new Map();
  const centerKey = (x,y,z) => Math.round(x*5) + '/' + Math.round(y*5) + '/' + Math.round(z*5);
  for (const b of worldBoxes) {
    if (b.tag !== 'window_glass') continue;
    const box = new THREE.Box3(new THREE.Vector3(b.minX,b.minY,b.minZ), new THREE.Vector3(b.maxX,b.maxY,b.maxZ));
    box.getCenter(point);
    centers.set(centerKey(point.x,point.y,point.z), { box, solid:b, faces:[] });
  }
  root.traverse(mesh => {
    const m = mesh.material;
    if (!mesh.isMesh || !m?.userData || m.userData.vehicleWindow) return;
    if (!m.userData.buildingWindow && !(m.transparent && m.opacity < .65 && m.roughness < .18)) return;
    mesh.updateWorldMatrix(true,false);
    const geo = mesh.geometry;
    if (geo.userData.curtain) return curtainFaces(mesh,centers);
    if (!geo.boundingBox) geo.computeBoundingBox();
    for (let i=0; i<(mesh.isInstancedMesh ? mesh.count : 1); i++) {
      if (mesh.isInstancedMesh) {
        mesh.getMatrixAt(i,matrix);
        matrix.premultiply(mesh.matrixWorld);
      } else matrix.copy(mesh.matrixWorld);
      const box = geo.boundingBox.clone().applyMatrix4(matrix);
      geo.boundingBox.getSize(size);
      const e = matrix.elements;
      size.set(size.x*Math.hypot(e[0],e[1],e[2]),size.y*Math.hypot(e[4],e[5],e[6]),size.z*Math.hypot(e[8],e[9],e[10]));
      if (size.y < .35 || Math.max(size.x,size.z) < .35 || Math.min(size.x,size.z) > .48) continue;
      box.getCenter(point);
      // Opposite faces of a shell window have the same mid-plane.
      const offset = geo.userData.paneOffset;
      if (offset) {
        point.x -= e[8]*offset;
        point.y -= e[9]*offset;
        point.z -= e[10]*offset;
      }
      const id = centerKey(point.x,point.y,point.z);
      let p = centers.get(id);
      if (!p) centers.set(id,p = { box, faces:[] });
      p.box.union(box);
      if (!p.solid && Math.min(box.max.x-box.min.x,box.max.z-box.min.z)>.48) {
        p.local = geo.boundingBox;
        p.world = matrix.clone();
        p.inverse = matrix.clone().invert();
      }
      p.faces.push({ mesh, i });
    }
  });
  for (const p of centers.values()) {
    if (p.solid?.showroom) showroomPanes.push(p);
    const {min,max} = p.box;
    for (let x=cell(min.x); x<=cell(max.x); x++) {
      for (let z=cell(min.z); z<=cell(max.z); z++) {
        const k = key(x,z);
        if (!grid.has(k)) grid.set(k,[]);
        grid.get(k).push(p);
      }
    }
  }
}

// Remove panes from the hit index even if the blast only broke one window.
export function retireWindows(rec) {
  const root=rec.object, {x,z}=rec.xf;
  const radius=Math.max(rec.row.w||0,rec.row.d||0,rec.data?.tower?.w||0,rec.data?.tower?.d||0,36);
  const belongs=({mesh,i})=>{
    if (mesh.structureOwners?.[i]===rec) return true;
    if (root) for (let p=mesh;p;p=p.parent) if (p===root) return true;
    return false;
  };
  for (let a=cell(x-radius);a<=cell(x+radius);a++) for(let b=cell(z-radius);b<=cell(z+radius);b++) {
    const list=grid.get(key(a,b));
    if (!list) continue;
    for(const pane of list) {
      if (pane.broken || !pane.faces.some(belongs)) continue;
      pane.broken=true;
      clearCrack(pane);
      if (pane.cells) for (const p of pane.cells.values()) clearCrack(p);
    }
  }
}

function clearCrack(p) {
  p.crack?.removeFromParent();
  p.crack = null;
}

function crack(p, hit, normal, parent) {
  if (!p.crack) {
    p.crack = crackMesh(hit, normal);
    parent.attach(p.crack);
  } else p.crack.scale.multiplyScalar(1.6);
}

// Corners of a static pane, in world space.
function corners(p) {
  if (p.face) {
    const {start,step,cols,floors,mesh,axis} = p.face;
    const x = p.id%cols, y = Math.floor(p.id/cols);
    return [[x,y],[x+1,y],[x+1,y+1],[x,y+1]].map(([u,v]) => {
      const c = start.clone();
      c[axis] += u*step[axis];
      c.y += Math.min(v,floors)*step.y;
      return c.applyMatrix4(mesh.matrixWorld);
    });
  }
  const box = p.inverse ? p.local : p.box;
  const mid = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const u = size.x<size.z ? 'z' : 'x';
  return [[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b]) => {
    const c = mid.clone();
    c[u] += a*size[u]/2;
    c.y += b*size.y/2;
    return p.inverse ? c.applyMatrix4(p.world) : c;
  });
}

function shatter(p, blast=false) {
  clearCrack(p);
  p.broken = true;
  const quad = corners(p);
  worldShards(quad);
  burst(quad, blast ? 3 : 8);
  if (p.face) return cutCurtain(p);
  if (p.solid && !blast) removeSolidBox(p.solid);
  for (const {mesh,i} of p.faces) {
    if (mesh.isInstancedMesh) {
      mesh.setMatrixAt(i,zero);
      mesh.instanceMatrix.needsUpdate = true;
    } else mesh.visible = false;
  }
}

// Only inspect the glass-bearing meshes of nearby vehicles. Shell panes
// share one indexed material group until the first destructive impact.
const cache = new WeakMap();
function windows(v) {
  let list = cache.get(v.root);
  if (list) return list;
  list = [];
  v.root.traverse(mesh => {
    if (!mesh.isMesh) return;
    const ranges = mesh.geometry.userData.panes;
    if (ranges || mesh.material?.userData?.vehicleWindow) {
      list.push({mesh, panes:(ranges || [null]).map(range => ({range}))});
    }
  });
  cache.set(v.root,list);
  return list;
}

function breakPart(mesh,p) {
  clearCrack(p);
  p.broken = true;
  p.shards = shardMeshFor(mesh, p.range);
  if (!p.range) { mesh.visible = false; return; }
  if (!mesh.userData._deformCloned) {
    mesh.geometry = mesh.geometry.clone();
    mesh.userData._deformCloned = true;
  }
  const { start,count } = p.range, index = mesh.geometry.index;
  p.saved = index.array.slice(start,start+count);
  index.array.fill(0,start,start+count);
  index.needsUpdate = true;
}

export function resetGlass(v) {
  for (const {mesh,panes} of cache.get(v.root) || []) {
    for (const p of panes) {
      clearCrack(p);
      p.shards?.removeFromParent();
      p.shards?.geometry.dispose();
      p.shards = null;
      if (p.saved) {
        mesh.geometry.index.array.set(p.saved,p.range.start);
        mesh.geometry.index.needsUpdate = true;
        p.saved = null;
      } else if (p.broken) mesh.visible = true;
      p.broken = false;
      p.hits = 0;
    }
  }
  v.glassBroken = false;
}

export function breakVehicleWindows(v, audible=true) {
  let changed = false;
  for (const {mesh,panes} of windows(v)) {
    for (const p of panes) if (!p.broken) {
      breakPart(mesh,p);
      changed = true;
    }
  }
  v.glassBroken = true;
  if (changed && audible) playBreak(v);
  return changed;
}

function vehicleHit(v) {
  let best;
  for (const {mesh,panes} of windows(v)) {
    if (panes.length === 1 && panes[0].broken) continue;
    mesh.updateWorldMatrix(true,false);
    const hit = ray.intersectObject(mesh,false)[0];
    if (!hit || (best && hit.distance >= best.distance)) continue;
    const p = panes.find(({range}) => !range ||
      (hit.faceIndex*3 >= range.start && hit.faceIndex*3 < range.start+range.count));
    if (p && !p.broken) best = { ...hit, p };
  }
  return best;
}

function applyHit(hit,bat) {
  const {p,object,face} = hit;
  if (bat && (p.hits = (p.hits || 0)+1) < 3) {
    const normal = face ? face.normal.clone().transformDirection(object.matrixWorld)
      : p.box.getSize(new THREE.Vector3()).x < p.box.max.z-p.box.min.z
        ? new THREE.Vector3(1,0,0) : new THREE.Vector3(0,0,1);
    if (p.inverse) {
      const size = p.local.getSize(new THREE.Vector3());
      normal.set(size.x<size.z ? 1 : 0,0,size.x<size.z ? 0 : 1).transformDirection(p.world);
    }
    if (normal.dot(ray.ray.direction)>0) normal.negate();
    const parent = object || p.faces[0]?.mesh.parent;
    if (parent) crack(p,hit.point,normal,parent);
    sfx.hit(hit.point);
  } else {
    if (object) breakPart(object,p);
    else shatter(p);
    playBreak(hit.point);
  }
  return hit.distance;
}

export function shootVehicleWindow(v,origin,dir,length) {
  ray.set(origin,dir);
  ray.far = length;
  const hit = vehicleHit(v);
  if (hit) applyHit(hit,false);
}

export function hitWindow(origin,dir,length,bat=false,includeVehicles=true) {
  ray.set(origin,dir);
  ray.far = length;
  ray.ray.at(length,end);
  if (!Number.isFinite(end.x+end.y+end.z) || length<=0) return Infinity;
  let best;
  for (let x=cell(Math.min(origin.x,end.x)); x<=cell(Math.max(origin.x,end.x)); x++) {
    for (let z=cell(Math.min(origin.z,end.z)); z<=cell(Math.max(origin.z,end.z)); z++) {
      const list = grid.get(key(x,z));
      if (!list) continue;
      for (let p of list) {
        if (p.broken || !ray.ray.intersectBox(p.box,point)) continue;
        if (p.inverse) {
          if (!localRay.copy(ray.ray).applyMatrix4(p.inverse).intersectBox(p.local,point)) continue;
          point.applyMatrix4(p.world);
        }
        const distance = origin.distanceTo(point);
        if (distance <= ray.far) {
          if (p.curtain) {
            const local = p.mesh.worldToLocal(point.clone()).sub(p.start);
            const x = Math.min(p.cols-1,Math.max(0,Math.floor(local[p.axis]/p.step[p.axis])));
            const y = Math.min(Math.ceil(p.floors)-1,Math.max(0,Math.floor(local.y/p.step.y)));
            p = curtainCell(p,x,y);
            if (p.broken) continue;
          }
          best = {p,distance,point:point.clone()};
          ray.far = distance;
        }
      }
    }
  }
  if (includeVehicles) for (const v of vehicles) {
    if (!v?.root || v.destroyed || (gameState.inCar && vehicles[gameState.activeCarIndex]===v)) continue;
    if (v.x < Math.min(origin.x,end.x)-12 || v.x > Math.max(origin.x,end.x)+12 ||
        v.z < Math.min(origin.z,end.z)-12 || v.z > Math.max(origin.z,end.z)+12) continue;
    const hit = vehicleHit(v);
    if (hit) { best = hit; ray.far = hit.distance; }
  }
  return best ? applyHit(best,bat) : Infinity;
}

// Sweep the driven chassis up to the next physics step. Test each bay
// separately so neighbouring panes and the structural posts stay intact.
export function driveThroughGlass(position, yaw, half, vx, vz, dt) {
  const sin = Math.abs(Math.sin(yaw)), cos = Math.abs(Math.cos(yaw));
  const reachX = half.x * cos + half.z * sin;
  const reachZ = half.z * cos + half.x * sin;
  for (const pane of showroomPanes) {
    if (pane.broken) continue;
    const { min, max } = pane.box;
    if (position.y + half.y < min.y || position.y - half.y > max.y) continue;
    const side = max.x - min.x < max.z - min.z;
    const normalSpeed = side ? vx : vz;
    if (Math.abs(normalSpeed) < 2) continue;
    const gap = side
      ? (vx > 0 ? min.x - position.x : position.x - max.x) - reachX
      : (vz > 0 ? min.z - position.z : position.z - max.z) - reachZ;
    const time = Math.max(0, gap - .04) / Math.abs(normalSpeed);
    if (gap < -.15 || time > Math.max(dt, 1 / 60)) continue;
    const contact = side ? position.z + vz * time : position.x + vx * time;
    if (side ? contact + reachZ < min.z || contact - reachZ > max.z
             : contact + reachX < min.x || contact - reachX > max.x) continue;
    shatter(pane);
    playBreak(pane.box.clampPoint(position, new THREE.Vector3()));
  }
}

export function blastWindows(center,radius) {
  if (!Number.isFinite(center.x+center.y+center.z+radius)) return;
  const removed = new Set();
  const visited = new Set();
  let changed = false;
  for (let x=cell(center.x-radius); x<=cell(center.x+radius); x++) {
    for (let z=cell(center.z-radius); z<=cell(center.z+radius); z++) {
      const list = grid.get(key(x,z));
      if (!list) continue;
      for (const p of list) {
        if (p.broken || p.box.distanceToPoint(center)>radius) continue;
        if (p.curtain) {
          if (visited.has(p.curtain)) continue;
          visited.add(p.curtain);
          const local = p.mesh.worldToLocal(center.clone());
          if (!p.mesh.geometry.boundingBox) p.mesh.geometry.computeBoundingBox();
          const outer = p.mesh.geometry.boundingBox.max;
          if (Math.hypot(Math.abs(local.x)+outer.x,Math.abs(local.y)+outer.y,Math.abs(local.z)+outer.z)<=radius) {
            p.mesh.visible = false;
            for (const f of p.curtain) {
              f.broken = true;
              for (const c of f.cells.values()) clearCrack(c);
            }
          } else for (const f of p.curtain) {
            for (let y=0; y<f.floors; y++) for (let x=0; x<f.cols; x++) {
              point.copy(f.start).addScaledVector(f.step,x+.5);
              point.y = f.start.y+f.step.y*(y+Math.min(1,f.floors-y)*.5);
              if (point.distanceToSquared(local)<=radius*radius) shatter(curtainCell(f,x,y),true);
            }
          }
          changed = true;
          continue;
        }
        shatter(p,true);
        if (p.solid) removed.add(p.solid);
        changed = true;
      }
    }
  }
  // Compact once instead of repeatedly splicing a large collider array.
  if (removed.size) {
    let n=0;
    for (const b of worldBoxes) {
      if (removed.has(b)) unindexBox(b);
      else worldBoxes[n++] = b;
    }
    worldBoxes.length = n;
  }
  for (const v of vehicles) {
    if (v?.root && Math.hypot(v.x-center.x,v.y-center.y,v.z-center.z)<=radius)
      changed = breakVehicleWindows(v,false) || changed;
  }
  if (changed) playBreak(center);
}
