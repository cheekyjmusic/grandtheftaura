import * as THREE from 'three';
import { solveLimb } from './bikeRider.js';

const smooth = THREE.MathUtils.smoothstep;
const down = new THREE.Vector3(0, -1, 0);
const shoulder = new THREE.Vector3();
const reach = new THREE.Vector3();
const bend = new THREE.Vector3();
const wristAxis = new THREE.Vector3();

export function startDriverPull(v, mesh, landing, onLand) {
  // Work in world units after detaching from the scaled vehicle chassis.
  const seated = mesh.position.clone();
  const scale = mesh.scale.x;
  const yaw = v.yaw;
  const outward = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
  const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const grip = new THREE.Vector3();
  const animation = { offset: 1.08, grip, contact: 0, pose, finish };
  let landed = false;

  function finish() {
    if (landed) return;
    landed = true;
    animation.contact = 0;
    mesh.position.copy(landing);
    mesh.scale.setScalar(1);
    mesh.rotation.set(0, yaw - Math.PI / 2, 0);
    const u = mesh.userData;
    u.hip.position.y = 0.88;
    for (const joint of [u.torso, u.head, u.legL, u.legR, u.kneeL, u.kneeR, u.armL, u.armR, u.elbowL, u.elbowR]) {
      joint.rotation.set(0, 0, 0);
    }
    onLand();
  }

  function pose(t, proxy) {
    if (landed) return;
    proxy.armR.rotation.set(0, 0, 0);
    proxy.elbowR.rotation.set(0, 0, 0);
    if (t >= animation.offset) {
      finish();
      return;
    }
    if (t <= 0.19) return;
    const grab = smooth(t, 0.19, 0.42);
    const pull = smooth(t, 0.42, 0.84);
    const release = smooth(t, 0.84, animation.offset);
    const contact = grab * (1 - release);
    animation.contact = contact;
    const u = mesh.userData;
    const exit = 0.12 * grab + 0.65 * pull + 0.23 * release;
    mesh.position.lerpVectors(seated, landing, exit);
    mesh.position.y += Math.sin(exit * Math.PI) * 0.12;
    mesh.scale.setScalar(THREE.MathUtils.lerp(scale, 1, exit));
    mesh.rotation.set(0, yaw + Math.PI * (1 - 0.5 * grab - 0.5 * pull - 0.5 * release), 0);
    u.hip.position.y = 0.88 - 0.2 * contact;
    u.torso.rotation.set(-0.32 * contact, 0, 0.32 * pull * (1 - release));
    u.head.rotation.x = 0.22 * contact;
    u.legL.rotation.x = 1.24 * (1 - exit) + 0.48 * contact;
    u.legR.rotation.x = 1.24 * (1 - exit);
    u.kneeL.rotation.x = u.kneeR.rotation.x = -1.18 * (1 - exit);
    u.armL.rotation.x = 0.95 * (1 - release) + 0.75 * contact;
    u.armR.rotation.x = 0.95 * (1 - release) + 0.48 * contact;

    // Track the shirt at the shoulder as the driver twists out of the seat.
    u.armR.localToWorld(grip.set(0, 0, -0.07));
    proxy.torso.rotation.x = -0.48 * contact;
    proxy.armL.rotation.x = 0.6 * contact;
    proxy.armR.getWorldPosition(shoulder);
    reach.copy(grip).addScaledVector(outward, 0.5 - 0.12 * pull).addScaledVector(forward, 0.05);
    reach.sub(shoulder);
    // Step up to the cab on higher vehicles, keeping the shoulder below the grip.
    reach.y = Math.max(0, reach.y - 0.14);
    proxy.rig.position.addScaledVector(reach, contact);
    proxy.handR.getWorldPosition(reach).lerp(grip, contact);
    bend.copy(forward).addScaledVector(down, 1.5);
    wristAxis.copy(proxy.handR.position).normalize();
    solveLimb(proxy.armR, proxy.elbowR, wristAxis, proxy.handR.position.length(), reach, bend);
  }

  return animation;
}
