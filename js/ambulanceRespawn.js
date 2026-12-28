import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ambulanceParts, ambulanceTemplate } from './ambulanceRig.js';
import { registerAmbulance, vehicles } from './vehicles.js';
import * as THREE from 'three';
import { buildCharacterRig } from './characterModels.js';
import { worldRoot } from './engine.js';
import { aura, computeSupportFloor, terrainH } from './state.js';
import { STARTER_HOME } from './worldPlan.js';

// The ambulance points along its local +Z axis, with a working rear compartment.
const HOME = STARTER_HOME;
export const dropX = HOME.x + 5.6;
export const dropZ = HOME.z;
const stopX = HOME.x + 12;
const laneX = 380;
let ambulance;

let template;
let responder;
let cinematic;

export async function prepareAmbulanceFleet() {
  try {
    const { scene } = await new GLTFLoader().loadAsync('assets/models/vehicles/ambulance.glb');
    template = ambulanceTemplate(scene);
  } catch (error) {
    console.warn('Using backup ambulance', error);
  }
  // West row of ah/hospital_parking. Leave the access road unobstructed.
  for (const z of [52, 58]) registerAmbulance(makeParts(), -133, z, Math.PI / 2);
  prewarmAmbulance();
}

function makeParts() {
  if (template) return ambulanceParts(template);
  const root = new THREE.Group();
  root.name = 'Aura General Hospital ambulance';
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f5f6, roughness: .36 });
  const red = new THREE.MeshStandardMaterial({ color: 0xc52232 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x242a31 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x39515d, roughness: .24, metalness: .3 });
  const metal = new THREE.MeshStandardMaterial({ color: 0xa8b2ba, metalness: .65 });
  const light = new THREE.MeshStandardMaterial({ color: 0xe33a38, emissive: 0xf82424, emissiveIntensity: .8 });
  const blue = new THREE.MeshStandardMaterial({ color: 0x3079ef, emissive: 0x225bff, emissiveIntensity: .8 });
  const interior = new THREE.MeshStandardMaterial({ color: 0xdce5e7, side: THREE.DoubleSide });
  const ceiling = new THREE.MeshStandardMaterial({ color: 0xe5fbff, emissive: 0x9abac3, emissiveIntensity: .65 });
  function box(parent, w, h, d, x, y, z, material) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  box(root, 2.25, .28, 5.7, 0, .57, .1, dark);
  box(root, 2.16, .84, 2.3, 0, 1.03, 1.74, white);
  box(root, 2.12, .8, 1.55, 0, 1.85, 1.3, white);
  box(root, 1.88, .67, .06, 0, 1.85, 2.1, glass).rotation.x = -.16;
  box(root, 2.08, .22, .15, 0, .75, 2.96, metal);
  box(root, 1.1, .22, .08, 0, 1.02, 2.93, dark);
  for (const side of [-1, 1]) {
    box(root, .05, .55, .85, side * 1.075, 1.87, 1.47, glass);
    box(root, .18, .25, .22, side * 1.23, 1.77, 1.78, dark);
    box(root, .45, .25, .08, side * .79, 1.05, 2.94, ceiling);
    box(root, .12, 1.95, 3.68, side * 1.12, 1.7, -1.04, white);
    box(root, .045, .28, 3.65, side * 1.19, 1.22, -1.04, red);
    box(root, .05, .58, .18, side * 1.19, 2.03, -1.1, red);
    box(root, .05, .18, .58, side * 1.19, 2.03, -1.1, red);
    box(root, .15, .31, .08, side * 1.08, 1.03, -2.93, light);
  }
  box(root, 2.36, .13, 3.68, 0, 2.74, -1.04, white);
  box(root, 2.11, .12, 3.66, 0, .76, -1.04, interior);
  box(root, 2.12, 1.95, .1, 0, 1.7, .79, interior);
  box(root, 1.5, .055, .4, 0, 2.65, -.65, ceiling);
  box(root, .66, .15, 1.85, 0, .98, -.83, metal);
  box(root, .65, .11, 1.8, 0, 1.1, -.83, new THREE.MeshStandardMaterial({ color: 0x638d98 }));
  box(root, 1.42, .13, .3, 0, 2.79, 1.5, dark);
  box(root, .68, .12, .29, -.36, 2.88, 1.5, light);
  box(root, .68, .12, .29, .36, 2.88, 1.5, blue);
  const doors = [-1, 1].map(side => {
    const hinge = new THREE.Group();
    hinge.position.set(side * 1.13, 0, -2.89);
    root.add(hinge);
    const x = -side * .56;
    box(hinge, 1.1, 1.95, .10, x, 1.7, 0, white);
    box(hinge, .77, .59, .05, x, 2.13, -.064, glass);
    box(hinge, 1.08, .28, .04, x, 1.22, -.067, red);
    box(hinge, .14, .06, .06, -side * .91, 1.46, -.09, metal);
    return hinge;
  });
  box(root, 2.4, .15, .27, 0, .65, -2.98, metal);
  const wheels = [];
  for (const x of [-1.12, 1.12]) for (const z of [-1.92, 1.83]) {
    const wheel = new THREE.Group();
    wheel.position.set(x, .43, z);
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(.43, .43, .29, 24), dark);
    tire.rotation.z = Math.PI / 2;
    wheel.add(tire);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(.23, .23, .31, 16), metal);
    hub.rotation.z = Math.PI / 2;
    wheel.add(hub);
    root.add(wheel);
    wheels.push(wheel);
  }
  const chassis = new THREE.Group();
  for (const child of [...root.children]) if (!wheels.includes(child)) chassis.add(child);
  root.add(chassis);
  const wheelPivots = [wheels[1], wheels[3], wheels[0], wheels[2]];
  return { root, chassis, doors, light, blue, wheelPivots, wheelSpinners: wheelPivots,
    carScale: 1, wheelRadius: .43, cameraSeat: new THREE.Vector3(-.46,1.64,1.58) };
}

// The dispatched unit is created after the initial fleet, during respawn.
export function restoreDispatchedAmbulance(id) {
  if (id !== JSON.stringify(['ambulance', 'AMBULANCE', stopX, dropZ])) return null;
  return registerAmbulance(makeParts(), stopX, dropZ, Math.PI / 2);
}

function buildAmbulance() {
  const parts = makeParts();
  const { root } = parts;
  const doctors = [
    buildCharacterRig({ outfit: 'doctor', height: 1.72, skinColor: 0x98705a, hairstyle: 'short', lod: 'high' }),
    buildCharacterRig({ outfit: 'doctor', height: 1.66, skinColor: 0xe0ae87, hairstyle: 'short', hairColor: 0x563824, lod: 'high' })
  ];
  doctors.forEach(doctor => root.add(doctor.rig));
  // Keep the light count constant across camera cuts. Three compiles a
  // different lighting program for every material when that count changes.
  const cabinLight = new THREE.PointLight(0xe2f4ff, 0, 4);
  worldRoot.add(cabinLight);
  return { ...parts, doctors, cabinLight, route: null, flashTime: 0, responding: false };
}

function floor(x, z) {
  return computeSupportFloor(x, z, terrainH(x, z) + .3, .45);
}

function place(x, z, yaw) {
  const y = floor(x, z);
  if (ambulance.route && responder) Object.assign(responder.vehicle, { x, y, z, yaw });
  ambulance.root.position.set(x, y, z);
  ambulance.root.rotation.y = yaw;
  ambulance.root.updateMatrix();
  ambulance.cabinLight.position.set(0, template ? 2.21 : 2.5, -.6).applyMatrix4(ambulance.root.matrix);
}

export function removeAmbulance() {
  if (!ambulance) return;
  if (!responder || ambulance !== responder) ambulance.root.removeFromParent();
  ambulance.cabinLight.intensity = 0;
  ambulance.route = null;
}

export function prewarmAmbulance() {
  if (!cinematic) cinematic = buildAmbulance();
  return cinematic.root;
}

export function startAmbulance() {
  prewarmAmbulance();
  ambulance = cinematic;
  ambulance.route = null;
  ambulance.cabinLight.intensity = 7;
  ambulance.flashTime = 0;
  ambulance.responding = true;
  worldRoot.add(ambulance.root);
  ambulance.doctors.forEach(doctor => { doctor.rig.visible = true; });
  setDoors(0);
  place(laneX - 4, dropZ, Math.PI / 2);
  return ambulance.root;
}

function setDoors(open) {
  ambulance.doors[0].rotation.y = open * 1.46;
  ambulance.doors[1].rotation.y = -open * 1.46;
}

function spin(distance) {
  for (const wheel of ambulance.wheelSpinners) wheel.rotation.x += distance / ambulance.wheelRadius;
}

export function poseDoctors(waking, kick = 0) {
  ambulance.doctors.forEach((doctor, index) => {
    const side = index ? 1 : -1;
    doctor.rig.position.set(side * (waking ? .71 : .58), template ? .55 : .78, waking ? -.7 : -2.06);
    doctor.rig.rotation.y = waking ? side * Math.PI / 2 : 0;
    doctor.torso.rotation.x = waking ? -.36 : -.06 - kick * .3;
    doctor.head.rotation.x = waking ? -.35 : -.1;
    doctor.armL.rotation.set(waking ? .5 : .8 * kick, 0, .14);
    doctor.armR.rotation.set(waking ? .5 : .8 * kick, 0, -.14);
    doctor.elbowL.rotation.x = doctor.elbowR.rotation.x = .45;
    doctor.legL.rotation.x = index ? kick * 1.15 : 0;
    doctor.legR.rotation.x = index ? 0 : kick * 1.15;
    doctor.kneeL.rotation.x = doctor.kneeR.rotation.x = -.1;
  });
}

const patientTarget = new THREE.Vector3();
export function ambulancePatientView(camera) {
  ambulance.root.localToWorld(camera.position.set(0, 1.23, -.74));
  camera.lookAt(ambulance.root.localToWorld(patientTarget.set(0, 2.43, -.7)));
}

export function ambulanceArrive(progress) {
  const x = THREE.MathUtils.lerp(laneX - 4, stopX, progress);
  spin(x - ambulance.root.position.x);
  place(x, dropZ, Math.PI / 2);
}

export function ambulanceDoors(open) { setDoors(open); }

export function departAmbulance() {
  setDoors(0);
  ambulance.doctors.forEach(doctor => { doctor.rig.visible = false; });
  ambulance.cabinLight.intensity = 0;
  cinematic.root.removeFromParent();
  // Re-dispatch an unclaimed unit. A stolen ambulance stays where the player left it.
  const previous = responder?.vehicle;
  if (!previous || !vehicles.includes(previous) || previous.destroyed || previous.entryAnim ||
      previous.occupants.length || previous.claimed || previous.onFire) {
    const parts = makeParts();
    const vehicle = registerAmbulance(parts, stopX, dropZ, Math.PI / 2);
    responder = { ...parts, vehicle, cabinLight: cinematic.cabinLight };
  }
  ambulance = responder;
  ambulance.responding = true;
  ambulance.flashTime = cinematic.flashTime;
  const hospital = aura.hospitalAmbulance;
  const hx = hospital?.x ?? -150;
  const hz = hospital?.z ?? 24;
  // Approach the hospital from its emergency entrance on the north-facing side.
  const streetZ = Math.floor((hz - 24) / 48) * 48 + 24;
  const streetX = [-120, -72, -24, 24, 72, 120].filter(x => Math.abs(x - hx) >= 26)
    .sort((a, b) => Math.abs(a - hx) - Math.abs(b - hx))[0];
  ambulance.route = [[laneX, dropZ], [laneX, -122], [212, -122], [212, -96], [120, -96], [streetX, -96], [streetX, streetZ], [hx, streetZ], [hx, hz]];
  place(stopX, dropZ, Math.PI / 2);
}

export function updateAmbulance(dt) {
  if (!ambulance || ambulance.root.parent !== worldRoot) return;
  if (ambulance === responder) {
    const v = responder.vehicle;
    if (v.entryAnim || v.occupants.length || v.destroyed || v.onFire) {
      v.claimed = true;
      ambulance.route = [];
    }
  }
  if (ambulance.responding) {
    ambulance.flashTime += dt;
    const redOn = Math.floor(ambulance.flashTime * 5) % 2 === 0;
    ambulance.light.emissiveIntensity = redOn ? 2.4 : .25;
    ambulance.blue.emissiveIntensity = redOn ? .15 : 2.4;
  }
  if (!ambulance.route) return;
  const target = ambulance.route[0];
  if (!target) {
    ambulance.route = null;
    ambulance.responding = false;
    ambulance.light.emissiveIntensity = .15;
    ambulance.blue.emissiveIntensity = 0;
    ambulance = null;
    return;
  }
  const { x, z } = ambulance.root.position;
  const dx = target[0] - x, dz = target[1] - z;
  const distance = Math.hypot(dx, dz);
  const speed = ambulance.route.length === 9 ? 3.5 : 15;
  const move = Math.min(distance, speed * dt);
  if (distance > .001) {
    const yaw = Math.atan2(dx, dz);
    const turn = Math.atan2(Math.sin(yaw - ambulance.root.rotation.y), Math.cos(yaw - ambulance.root.rotation.y));
    place(x + dx * move / distance, z + dz * move / distance, ambulance.root.rotation.y + turn * Math.min(1, dt * 8));
    spin(move);
  }
  if (distance <= move + .001) ambulance.route.shift();
}
