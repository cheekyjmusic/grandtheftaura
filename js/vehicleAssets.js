import { vehicleGlass } from './gpuWorld/glass.js';
import { vehicleLevels } from './vehicleLod.js';
import * as THREE from 'three';
import { createPlume } from './particles.js';
import { carPaint } from './carPaint.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const DEFAULT_SCALE = 1.35;
export const BUS_DEFAULT_SCALE = 1.2;
export const TRUCK_DEFAULT_SCALE = 1.2;
export const TRAILER_DEFAULT_SCALE = 1.2;
export const JETSKI_DEFAULT_SCALE = 1.25;

export const BUS_SEAT_ANCHORS = [
  [-0.62, 1.95, 3.30],
  [ 0.66, 1.95, 2.30],
  [-0.66, 1.95, 2.30],
  [ 0.66, 1.95, 1.20],
  [-0.66, 1.95, 1.20],
  [ 0.66, 1.95, 0.10],
  [-0.66, 1.95, 0.10],
  [ 0.66, 1.95, -1.00]
];

const loader = new GLTFLoader();
const textures = new THREE.TextureLoader();
function display(name) {
  const map = textures.load('assets/images/' + name + '.png');
  map.flipY = false; // exported glTF UVs
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshBasicMaterial({ map, toneMapped: false, side: THREE.DoubleSide });
}

const materials = {
  carSpeedometer: display('carSpeedometer'),
  carScreen: display('carScreen'),
  led: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, side: THREE.DoubleSide }),
  glass: new THREE.MeshPhysicalMaterial({
    color: 0x537380, metalness: 0.24, roughness: 0.09, clearcoat: 1,
    transparent: true, opacity: 0.36, depthWrite: false, side: THREE.DoubleSide
  })
};
materials.glass.userData.vehicleWindow = true;
vehicleGlass(materials.glass);

// Preload once so traffic, multiplayer and world builders can spawn synchronously.
async function loadTemplate(id) {
  const { scene } = await loader.loadAsync('assets/models/vehicles/' + id + '.glb');
  const root = scene.children[0];
  root.traverse(o => {
    if (o.userData.props) Object.assign(o.userData, JSON.parse(o.userData.props));
    // Tire puncture and repair address the first child independently of the rim.
    if (o.userData.role?.startsWith('wheelSpinners')) {
      const index = o.children.findIndex(child => child.userData.slot === 'rubber');
      if (index < 0) throw new Error(`Missing tire in ${id}/${o.name}`);
      o.children.unshift(...o.children.splice(index, 1));
    }
    if (!o.isMesh) return;
    const slot = o.userData.slot;
    const m = o.material = materials[slot] || o.material;
    m.userData.authoredPBR = true;
    m.userData.shared = true;
    m.side = THREE.DoubleSide;
    if (slot === 'mirror') o.userData.vehicleMirrorGlass = m.userData.vehicleMirrorGlass = true;
    if (slot === 'lens') {
      m.depthWrite = false;
      m.opacity = 0.22;
      o.renderOrder = 2;
    }
    o.castShadow = !m.transparent && !m.isMeshBasicMaterial;
    o.receiveShadow = o.castShadow;
  });
  return [id, root];
}

const fleet = new Map(await Promise.all([
  'mustang', 'traffic', 'supercar', 'bus', 'tractor', 'daycab', 'trailer', 'motorcycle', 'jetski'
].map(loadTemplate)));

const finishes = new Map();
function finish(slot, color) {
  const key = slot + '/' + color;
  if (!finishes.has(key)) {
    const paint = slot === 'paint';
    const mat = paint ? carPaint(color) : new THREE.MeshPhysicalMaterial({
      color, metalness: 0.34, roughness: 0.38,
      clearcoat: paint ? 0.96 : 0.5, clearcoatRoughness: 0.13, side: THREE.DoubleSide
    });
    mat.userData.shared = mat.userData.authoredPBR = true;
    finishes.set(key, mat);
  }
  return finishes.get(key);
}

function spawn(id, cfg, defaultScale, body = 0xdc2626, accent = 0xf8fafc) {
  const root = fleet.get(id).clone();
  root.userData.carModel = id;
  const parts = JSON.parse(root.userData.spec);
  const { x = 0, y, z = 0, yaw = 0, scale } = cfg;
  parts.name = root.userData.studioName = cfg.name ?? parts.name;
  parts.carScale = Number.isFinite(scale) && scale > 0.2 ? scale : defaultScale;
  parts.cameraYaw = yaw + Math.PI;
  parts.lastCameraYaw = yaw;
  parts.wheelPivots = [];
  parts.wheelSpinners = [];
  for (const key of ['cameraSeat', 'fifthWheelAnchor', 'kingpinAnchor']) {
    if (parts[key]) parts[key] = new THREE.Vector3().fromArray(parts[key]);
  }
  const colors = { paint: cfg.bodyHex ?? body, accent: cfg.accentHex ?? accent, hull: cfg.hullHex ?? 0xf1f5f9 };
  root.traverse(o => {
    const { role, slot } = o.userData;
    if (role) {
      const wheel = /^(wheelPivots|wheelSpinners)(\d+)$/.exec(role);
      if (wheel) parts[wheel[1]][Number(wheel[2])] = o;
      else parts[role] = o;
      if (role.startsWith('flame')) o.visible = false;
    }
    if (slot === 'glass') parts.windowMaterial = o.material;
    if (Object.hasOwn(colors, slot)) o.material = finish(slot, colors[slot]);
  });
  if (id === 'supercar' || id === 'mustang') {
    for (const side of ['flameL', 'flameR']) {
      const anchor = parts[side];
      const plume = createPlume(true);
      plume.name = side;
      plume.position.copy(anchor.position);
      plume.scale.setScalar(0.34);
      plume.material.blending = THREE.AdditiveBlending;
      anchor.parent.add(plume);
      anchor.removeFromParent();
      parts[side] = plume;
    }
  }
  if (parts.isTrailer) {
    if (cfg.hasReeferUnit === false) parts.reefer.removeFromParent();
    if (cfg.hasAeroSkirts === false) parts.skirts.removeFromParent();
    (cfg.landingGearDown ? parts.legsUp : parts.legsDown).removeFromParent();
  }
  if (parts.lightbar) {
    parts.isPolice = !!cfg.isPolice;
    parts.isCoupe = cfg.isCoupe ?? true;
    if (!parts.isPolice) {
      parts.lightbar.removeFromParent();
      parts.lr = parts.lb = parts.lightbar = null;
    }
  }
  root.position.set(x, Number.isFinite(y) ? y : parts.isJetski ? 0 : 0.12, z);
  root.rotation.set(0, yaw, 0, 'YXZ');
  (parts.isJetski ? parts.chassis : root).scale.setScalar(parts.carScale);
  if (!parts.isJetski) {
    const variant = [id,!!parts.isPolice,!!parts.reefer?.parent,!!parts.skirts?.parent,!!parts.legsDown?.parent].join('/');
    parts.lod = vehicleLevels(root,variant,colors);
  }
  return parts;
}

export function buildSportsCarMesh(cfg = {}) {
  if (cfg.model === 'mustang') return spawn('mustang', cfg, DEFAULT_SCALE);
  if (cfg.isSupercar) return spawn('supercar', cfg, DEFAULT_SCALE);
  // The Toyota Camry is the common body for traffic and parked cars.
  return spawn('traffic', cfg, DEFAULT_SCALE);
}
export function buildBusMesh(cfg = {}) {
  return spawn('bus', cfg, BUS_DEFAULT_SCALE, 0xf59e0b, 0x0f172a);
}
export function buildSemiTruckMesh(cfg = {}) {
  return spawn(cfg.hasSleeper === false ? 'daycab' : 'tractor', cfg, TRUCK_DEFAULT_SCALE, 0xb91c1c);
}
export function buildTrailerMesh(cfg = {}) {
  return spawn('trailer', cfg, TRAILER_DEFAULT_SCALE, 0xf8fafc, 0xb91c1c);
}
export function buildMotorcycleMesh(cfg = {}) {
  return spawn('motorcycle', cfg, DEFAULT_SCALE);
}
export function buildJetskiMesh(cfg = {}) {
  return spawn('jetski', cfg, JETSKI_DEFAULT_SCALE, 0x0ea5e9, 0xfacc15);
}

const _upAxis = new THREE.Vector3(0, 1, 0);
export function coupleTrailerToTruck(truck, trailer, articulationYaw = 0) {
  if (!truck?.root || !trailer?.root || !truck.fifthWheelAnchor || !trailer.kingpinAnchor) return;
  truck.root.updateMatrixWorld(true);
  const worldHitch = truck.fifthWheelAnchor.clone().applyMatrix4(truck.root.matrixWorld);
  const trailerYaw = truck.root.rotation.y + articulationYaw;
  trailer.root.rotation.y = trailerYaw;

  const kpOffset = trailer.kingpinAnchor.clone()
    .multiplyScalar(trailer.carScale || 1)
    .applyAxisAngle(_upAxis, trailerYaw);

  trailer.root.position.subVectors(worldHitch, kpOffset);
  trailer.root.updateMatrixWorld(true);
}
