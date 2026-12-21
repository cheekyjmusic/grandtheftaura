import * as THREE from 'three';
import { camera, worldRoot } from './engine.js';
import { gameState, player, driveableRamps, terrainH } from './state.js';
import { querySolidBoxes } from './worldkit.js';
import { itemModel } from './itemModels.js';

// Static mesh placement. The model's longest axis becomes its local Y axis.
const range = 4;
const ray = new THREE.Ray();
const box = new THREE.Box3();
const point = new THREE.Vector3();
const normal = new THREE.Vector3();
const direction = new THREE.Vector3();
const tangent = new THREE.Vector3();
const side = new THREE.Vector3();
const basis = new THREE.Matrix4();
const pose = new THREE.Quaternion();
const position = new THREE.Vector3();
const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x9fffe2, transparent: true, opacity: .95, depthWrite: false });
const ghostMaterial = new THREE.MeshBasicMaterial({ color: 0x73ffce, transparent: true, opacity: .12, depthWrite: false });
let template, preview, valid = false, depth = 0;
const placed = [];

function prepare() {
  if (template) return true;
  const model = itemModel('dynamite');
  if (!model) return false;
  const bounds = new THREE.Box3().setFromObject(model);
  const size = bounds.getSize(new THREE.Vector3());
  const center = bounds.getCenter(new THREE.Vector3());
  const axis = size.x >= size.y && size.x >= size.z ? new THREE.Vector3(1, 0, 0)
    : size.z >= size.y ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
  const centered = new THREE.Group();
  centered.position.copy(center).negate();
  centered.add(model);
  template = new THREE.Group();
  template.quaternion.setFromUnitVectors(axis, new THREE.Vector3(0, 1, 0));
  template.add(centered);
  // Bake the orientation into a parent so placement can use its own rotation.
  const oriented = new THREE.Group();
  oriented.add(template);
  template = oriented;
  const aligned = new THREE.Box3().setFromObject(template).getSize(new THREE.Vector3());
  depth = aligned.z * .5;
  preview = template.clone(true);
  const meshes = [];
  preview.traverse(o => { if (o.isMesh) meshes.push(o); });
  for (const mesh of meshes) {
    mesh.material = ghostMaterial;
    const lines = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 25), edgeMaterial);
    mesh.add(lines);
    mesh.castShadow = mesh.receiveShadow = false;
  }
  preview.visible = false;
  worldRoot.add(preview);
  return true;
}

function surfaceHit() {
  camera.updateMatrixWorld();
  if (gameState.thirdPerson) {
    const cp = Math.cos(player.pitch);
    direction.set(-Math.sin(player.yaw) * cp, Math.sin(player.pitch), -Math.cos(player.yaw) * cp);
    ray.set(new THREE.Vector3(player.x, player.y + player.eyeHeight, player.z), direction);
  } else {
    camera.getWorldDirection(direction);
    ray.set(camera.position, direction);
  }
  const end = ray.at(range, new THREE.Vector3());
  let distance = Infinity;
  const candidates = querySolidBoxes(Math.min(ray.origin.x, end.x), Math.max(ray.origin.x, end.x),
    Math.min(ray.origin.z, end.z), Math.max(ray.origin.z, end.z));
  for (const b of candidates) {
    if (b.dead || b.ramp) continue;
    box.min.set(b.minX, b.minY, b.minZ);
    box.max.set(b.maxX, b.maxY, b.maxZ);
    if (!ray.intersectBox(box, point)) continue;
    const d = point.distanceTo(ray.origin);
    if (d > range || d >= distance) continue;
    distance = d;
    position.copy(point);
    const faces = [Math.abs(point.x-b.minX), Math.abs(point.x-b.maxX),
      Math.abs(point.y-b.minY), Math.abs(point.y-b.maxY), Math.abs(point.z-b.minZ), Math.abs(point.z-b.maxZ)];
    const face = faces.indexOf(Math.min(...faces));
    normal.set(face === 0 ? -1 : face === 1 ? 1 : 0,
      face === 2 ? -1 : face === 3 ? 1 : 0, face === 4 ? -1 : face === 5 ? 1 : 0);
  }
  // Height fields include ramps and terrain. Find the first crossing, then refine it.
  function height(x, z) {
    let h = terrainH(x, z);
    for (const r of driveableRamps) {
      if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) h = Math.max(h, r.heightAt(x, z));
    }
    return h;
  }
  function clearance(t) {
    ray.at(t, point);
    return point.y - height(point.x, point.z);
  }
  let previous = 0, above = clearance(0) > 0;
  for (let t = .08; t <= Math.min(range, distance); t += .08) {
    const current = clearance(t) > 0;
    if (above && !current) {
      let lo = previous, hi = t;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) * .5;
        if (clearance(mid) > 0) lo = mid; else hi = mid;
      }
      if (hi < distance) {
        ray.at(hi, position);
        const { x, z } = position, e = .03;
        normal.set(height(x-e,z)-height(x+e,z), 2*e, height(x,z-e)-height(x,z+e)).normalize();
        distance = hi;
      }
      break;
    }
    above = current;
    previous = t;
  }
  return Number.isFinite(distance) && distance <= range;
}

export function updatePropPlacement() {
  valid = false;
  const slot = gameState.leftHotbar[gameState.activeLeftSlot];
  if (gameState.screen !== 'playing' || gameState.inCar || gameState.inventoryOpen ||
      gameState.kingpinDialogueActive || slot?.id !== 'dynamite' || !prepare()) {
    if (preview) preview.visible = false;
    return;
  }
  if (!surfaceHit()) {
    preview.visible = false;
    return;
  }
  // Wall props stand upright. On sloped ground, follow the surface plane.
  if (Math.abs(normal.y) < .55) tangent.set(0, 1, 0);
  else tangent.copy(direction);
  tangent.addScaledVector(normal, -tangent.dot(normal));
  if (tangent.lengthSq() < .001) {
    tangent.set(0, 0, -1).addScaledVector(normal, normal.z);
  }
  tangent.normalize();
  side.crossVectors(tangent, normal).normalize();
  basis.makeBasis(side, tangent, normal);
  pose.setFromRotationMatrix(basis);
  position.addScaledVector(normal, depth + .002);
  preview.position.copy(position);
  preview.quaternion.copy(pose);
  preview.visible = valid = true;
}

export function placeProp() {
  updatePropPlacement();
  if (!valid) return false;
  const slot = gameState.leftHotbar[gameState.activeLeftSlot];
  if (!slot || slot.count <= 0) return false;
  const mesh = template.clone(true);
  mesh.position.copy(position);
  mesh.quaternion.copy(pose);
  worldRoot.add(mesh);
  placed.push(mesh);
  return true;
}

export function clearPlacedProps() {
  for (const mesh of placed) worldRoot.remove(mesh);
  placed.length = 0;
}
