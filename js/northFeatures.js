// The Great Lake waterfall and the explorable cave on its north shore.
import * as THREE from 'three';
import { scene } from './engine.js';
import { FALLS, CAVE } from './upperCity.js';

const canvas = document.createElement('canvas');
canvas.width = 64; canvas.height = 256;
const c = canvas.getContext('2d');
c.fillStyle = 'rgba(150,200,225,.75)';
c.fillRect(0, 0, 64, 256);
for (let i = 0; i < 260; i++) {
  c.fillStyle = `rgba(255,255,255,${.2 + Math.random() * .6})`;
  c.fillRect(Math.random() * 64, Math.random() * 256, 1 + Math.random() * 2, 8 + Math.random() * 42);
}
const water = new THREE.CanvasTexture(canvas);
water.wrapS = water.wrapT = THREE.RepeatWrapping;
water.colorSpace = THREE.SRGBColorSpace;
const sheet = new THREE.MeshBasicMaterial({ map: water, transparent: true, depthWrite: false, side: THREE.DoubleSide });

const fall = new THREE.PlaneGeometry(16, 1, 8, 24);
const p = fall.attributes.position, uv = fall.attributes.uv;
for (let i = 0; i < p.count; i++) {
  const t = 1 - uv.getY(i);                        // 0 at the lip, 1 at the pool
  p.setXYZ(i, p.getX(i) * (1 + t * .25), FALLS.top * (1 - t * t) + .2, 13 * Math.sqrt(t) + .3);
}
const falls = new THREE.Mesh(fall, sheet);
falls.position.set(FALLS.x, 0, FALLS.z);
falls.onBeforeRender = () => { water.offset.y = (performance.now() * .0009) % 1; };
scene.add(falls);
const stream = new THREE.Mesh(new THREE.PlaneGeometry(16, 60).rotateX(-Math.PI / 2), sheet);
stream.position.set(FALLS.x, FALLS.top + .3, FALLS.z - 30);
scene.add(stream);
const foam = new THREE.Mesh(new THREE.CircleGeometry(14, 24).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0xeaf6fb, transparent: true, opacity: .6, depthWrite: false }));
foam.position.set(FALLS.x, .3, FALLS.z + 14);
scene.add(foam);

// Lumpy rock shells: a tunnel from the shore into a domed chamber.
const rock = new THREE.MeshStandardMaterial({ color: 0x6b625a, roughness: 1, flatShading: true,
  side: THREE.DoubleSide, emissive: 0x17120f });
function rough(geometry, amount) {
  const a = geometry.attributes.position;
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i), y = a.getY(i), z = a.getZ(i);
    const k = 1 + amount * Math.sin(x * 2.3 + z * 1.1) * Math.sin(y * 1.9 + z * .7);
    a.setXYZ(i, x * k, y * k, z);
  }
  geometry.computeVertexNormals();
  return geometry;
}
const add = (geometry, x, y, z, material = rock) => {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  scene.add(mesh);
  return mesh;
};
const length = CAVE.z0 - CAVE.z1 - 40;
// Half cylinder along z: inner wall you walk under, outer crag seen from outside.
for (const [r, h] of [[7.5, 7], [13, 17]]) {
  const tube = new THREE.CylinderGeometry(1, 1, length, 20, 14, true, Math.PI / 2, Math.PI)
    .rotateX(Math.PI / 2).scale(r, h, 1);
  add(rough(tube, .09), CAVE.x, CAVE.y, CAVE.z0 - 28 - length / 2);
}
add(rough(new THREE.RingGeometry(1, 1.75, 20, 2, 0, Math.PI).scale(7.5, 8.5, 1), .08), CAVE.x, CAVE.y, CAVE.z0 - 28);
const dome = new THREE.SphereGeometry(1, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(19, 14, 19);
// Leave a doorway in the dome where the tunnel arrives (+z side).
const source = dome.toNonIndexed().attributes.position, kept = [];
for (let i = 0; i < source.count; i += 3) {
  let z = 0, y = 0, x = 0;
  for (let k = 0; k < 3; k++) { x += source.getX(i + k) / 3; y += source.getY(i + k) / 3; z += source.getZ(i + k) / 3; }
  if (z > 13 && Math.abs(x) < 8 && y < 8) continue;
  for (let k = 0; k < 3; k++) kept.push(source.getX(i + k), source.getY(i + k), source.getZ(i + k));
}
const shell = new THREE.BufferGeometry();
shell.setAttribute('position', new THREE.Float32BufferAttribute(kept, 3));
shell.computeVertexNormals();
add(shell, CAVE.x, CAVE.y, CAVE.z1);

const crystal = new THREE.MeshBasicMaterial({ color: 0x67e8f9 });
for (let i = 0; i < 22; i++) {
  const a = i * 2.4, r = 11 + (i % 4) * 1.4;
  add(new THREE.ConeGeometry(.35 + (i % 3) * .2, 1.2 + (i % 5) * .5, 5),
    CAVE.x + Math.cos(a) * r, CAVE.y + .7, CAVE.z1 - Math.abs(Math.sin(a)) * r, crystal);
}
