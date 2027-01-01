import * as THREE from 'three';
import { streets, pointAlong } from './streetMap.js';
import { roadAt, coverAt } from './groundCover.js';
import { walkFloor } from './cityStreetPlan.js';
import { worldGround } from './worldTerrain.js';
import { UNIT_BOX, inst, querySolidBoxes } from './worldkit.js';

// A corner lies outside both carriageways. Try the four quadrants, including
// the two on the through street at a T junction.
function corner(x, z, a, b, det, place) {
  const wa = a.street.width/2 + .85, wb = b.street.width/2 + .85;
  for (const sa of [1,-1]) {
    for (const sb of [1,-1]) {
      const px = x + (sa*wa*b.dx - sb*wb*a.dx)/det;
      const pz = z + (sa*wa*b.dz - sb*wb*a.dz)/det;
      if (Math.hypot(px-x,pz-z) > Math.max(wa,wb)*2.5) continue;
      if (place(px,pz,[a,b])) return true;
    }
  }
}

function junction(a,b,place,junctions) {
  if (a.street.name === b.street.name) return;
  const det = a.dx*b.dz-a.dz*b.dx;
  if (Math.abs(det) < .38) return;
  const x = b.x-a.x, z = b.z-a.z;
  const t = (x*b.dz-z*b.dx)/det, u = (x*a.dz-z*a.dx)/det;
  if (t < -b.street.width/2 || t > a.length+b.street.width/2 ||
      u < -a.street.width/2 || u > b.length+a.street.width/2) return;
  const px = a.x+t*a.dx, pz = a.z+t*a.dz;
  if (junctions.some(p => Math.hypot(p.x-px,p.z-pz)<6)) return;
  if (corner(px,pz,a,b,det,place)) junctions.push({x:px,z:pz});
}

export function streetSignSites() {
  const sites = [], signed = new Set(), cells = new Map(), junctions = [];
  function place(x,z,roads) {
    if (roadAt(x,z,.35) || sites.some(p => Math.hypot(p.x-x,p.z-z)<9)) return false;
    const ground = worldGround(x,z);
    const surface = coverAt(x,z)?.y;
    const y = Math.max(ground, walkFloor(x,z), Number.isFinite(surface) ? surface : ground);
    if (!Number.isFinite(y) || y-ground>3) return false;
    const boxes = querySolidBoxes(x-.3,x+.3,z-.3,z+.3);
    if (boxes.some(b => b.minX<x+.3 && b.maxX>x-.3 && b.minZ<z+.3 && b.maxZ>z-.3 &&
        b.maxY>y+.55 && b.minY<y+3.6)) return false;
    sites.push({x,y,z,roads});
    for (const road of roads) signed.add(road.street);
    return true;
  }

  // Only compare segments in nearby blocks. The elevated interstate is
  // signed separately, since it crosses many streets without joining them.
  for (const street of streets) {
    if (street.row.prefab === 'freeway_i88') continue;
    for (let i=1; i<street.line.length; i++) {
      const [x,z] = street.line[i-1], [u,v] = street.line[i];
      const length = Math.hypot(u-x,v-z);
      const segment = {street,x,z,length,dx:(u-x)/length,dz:(v-z)/length};
      const nearby = new Set();
      for (let a=Math.floor((Math.min(x,u)-10)/64); a<=Math.floor((Math.max(x,u)+10)/64); a++) {
        for (let b=Math.floor((Math.min(z,v)-10)/64); b<=Math.floor((Math.max(z,v)+10)/64); b++) {
          const key = a*65536+b;
          const list = cells.get(key) || [];
          for (const other of list) if (other.street !== street) nearby.add(other);
          list.push(segment);
          cells.set(key,list);
        }
      }
      for (const other of nearby) junction(segment,other,place,junctions);
    }
  }
  // Give isolated roads and dead ends a roadside marker near an entrance.
  for (const street of streets) {
    if (signed.has(street)) continue;
    const offset = street.width/2 + 1;
    for (const fraction of [.1,.9,.5,.25,.75]) {
      const d = fraction*street.length;
      const [x,z] = pointAlong(street,d);
      const [a,b] = pointAlong(street,Math.max(0,d-2));
      const [u,v] = pointAlong(street,Math.min(street.length,d+2));
      const length = Math.hypot(u-a,v-b);
      const dx = (u-a)/length, dz = (v-b)/length;
      const road = {street,dx,dz};
      for (const distance of [offset,offset+2,offset+4]) {
        if (place(x-dz*distance,z+dx*distance,[road]) || place(x+dz*distance,z-dx*distance,[road])) break;
      }
      if (signed.has(street)) break;
    }
  }
  return sites;
}

// Pack the two-sided blades into a shared texture so hundreds of different
// street names don't each require a separate canvas and material.
export function buildStreetSigns() {
  if (typeof document === 'undefined') return;
  const sites = streetSignSites();
  const names = new Set(sites.flatMap(p => p.roads.map(r => r.street.name)));
  if (!names.size) return;
  const canvas = document.createElement('canvas');
  canvas.width = 4096;
  canvas.height = 64*Math.ceil(names.size/16);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#07583f';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.font = 'bold 32px "Archivo Narrow", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = ctx.fillStyle = '#f4fff6';
  ctx.lineWidth = 2;
  const blades = new Map();
  for (const name of names) {
    const x = blades.size%16*256, y = Math.floor(blades.size/16)*64;
    ctx.strokeRect(x+4,y+4,248,56);
    ctx.fillText(name,x+128,y+33,230);
    const geometry = new THREE.BoxGeometry(1,1,1);
    const uv = geometry.attributes.uv;
    for (let i=0; i<uv.count; i++) {
      const u = i<16 ? 2 : 2+252*uv.getX(i);
      const v = i<16 ? 2 : 2+60*uv.getY(i);
      uv.setXY(i,(x+u)/canvas.width,1-(y+64-v)/canvas.height);
    }
    blades.set(name,geometry);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const enamel = new THREE.MeshStandardMaterial({map, emissiveMap:map, emissive:0xaaaaaa, roughness:.45});
  enamel.userData.noBump = enamel.userData.authoredPBR = true;
  const steel = new THREE.MeshStandardMaterial({color:0xaab4b9, roughness:.4, metalness:.65});
  const detail = {tier:'detail'};
  for (const {x,y,z,roads} of sites) {
    const height = roads.length === 2 ? 3.48 : 3.02;
    inst(UNIT_BOX,steel,x,y+height/2,z,.075,height,.075,0,0,0,detail);
    roads.forEach(({street,dx,dz},i) => {
      inst(blades.get(street.name),enamel,x,y+2.8+i*.46,z,1.94,.43,.065,0,-Math.atan2(dz,dx),0,detail);
    });
  }
}
