import * as THREE from 'three';
import { placeArm } from './carHands.js';

const down = new THREE.Vector3(0, -1, 0);
const forward = new THREE.Vector3(0, 0, -1);
const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
const d = new THREE.Vector3(), pole = new THREE.Vector3(), target = new THREE.Vector3();
const q = new THREE.Quaternion();

const axis = new THREE.Vector3(), localDirection = new THREE.Vector3();
const bendJet = new THREE.Vector3(), palm = new THREE.Vector3();

export function poseJetHands(model, rig, camera, fpLeft, fpRight) {
  if (!rig) camera.updateMatrixWorld(true);
  for (let side = -1; side <= 1; side += 2) {
    // Grip centers in the steering pivot's local space, including its sweep.
    model.steeringPivot.localToWorld(target.set(-side * .31, .101, -.137));
    if (!rig) {
      placeArm(side < 0 ? fpLeft : fpRight, side, camera.worldToLocal(target));
      continue;
    }
    const arm = side < 0 ? rig.tpArmL : rig.tpArmR;
    const elbow = side < 0 ? rig.tpElbowL : rig.tpElbowR;
    const hand = side < 0 ? rig.tpHandL : rig.tpHandR;
    palm.copy(hand.position);
    palm.y -= .065;
    const reach = palm.length();
    bendJet.set(-side, -.8, -.3).transformDirection(model.root.matrixWorld);
    solveLimb(arm, elbow, palm.normalize(), reach, target, bendJet);
  }
}

function aimBone(bone, localAxis, worldDirection) {
  bone.parent.getWorldQuaternion(q).invert();
  localDirection.copy(worldDirection).applyQuaternion(q).normalize();
  bone.quaternion.setFromUnitVectors(localAxis, localDirection);
  bone.updateWorldMatrix(false, true);
}

// Two-bone IK with a pole vector to keep elbows and knees facing outward.
export function solveLimb(upper, lower, lowerAxis, length2, goal, bend) {
  upper.quaternion.identity();
  lower.quaternion.identity();
  upper.updateWorldMatrix(true, true);
  upper.getWorldPosition(a);
  lower.getWorldPosition(b);
  const length1 = a.distanceTo(b);
  const scale = upper.getWorldScale(c).x;
  const l2 = length2 * scale;
  d.subVectors(goal, a);
  const distance = THREE.MathUtils.clamp(d.length(), 0.001, length1 + l2 - 0.0001);
  d.normalize();
  pole.copy(bend).addScaledVector(d, -bend.dot(d)).normalize();
  const along = (length1 * length1 - l2 * l2 + distance * distance) / (2 * distance);
  const height = Math.sqrt(Math.max(0, length1 * length1 - along * along));
  c.copy(d).multiplyScalar(along).addScaledVector(pole, height);
  aimBone(upper, axis.copy(lower.position).normalize(), c);
  lower.getWorldPosition(b);
  c.subVectors(goal, b);
  aimBone(lower, lowerAxis, c);
}

export function poseBikeRider(v, rig) {
  const { tpRig, tpHip, tpTorso, tpHead, tpArmL, tpArmR, tpElbowL, tpElbowR,
    tpHandL, tpHandR, tpLegL, tpLegR, tpKneeL, tpKneeR } = rig;
  v.root.position.set(v.x, v.y, v.z);
  v.root.rotation.set(v.pitch || 0, v.yaw, v.roll || 0, 'YXZ');
  v.root.updateWorldMatrix(true, false);
  const scale = tpRig.scale.x;
  tpRig.position.copy(v.root.localToWorld(new THREE.Vector3(0, 1.04 - 0.88 * scale, -0.25)));
  v.root.getWorldQuaternion(q);
  tpRig.quaternion.copy(q).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
  tpHip.position.set(0, 0.88, 0);
  tpHip.rotation.set(0, 0, 0);
  tpTorso.rotation.set(-0.32, 0, 0);
  tpHead.rotation.set(0.14, 0, 0);
  tpRig.updateWorldMatrix(true, true);
  for (const side of [-1, 1]) {
    const left = side < 0;
    target.set(-side * 0.30, 1.20, 0.38);
    v.root.localToWorld(target);
    const bend = new THREE.Vector3(-side, -0.8, -0.3).transformDirection(v.root.matrixWorld);
    solveLimb(left ? tpArmL : tpArmR, left ? tpElbowL : tpElbowR,
      down, 0.26, target, bend);
    const phase = (v.pedalPhase || 0) + (left ? 0 : Math.PI);
    target.set(-side * 0.16, 0.34 + Math.sin(phase) * 0.11, -0.12 + Math.cos(phase) * 0.11);
    v.root.localToWorld(target);
    bend.set(0, 0, 1).transformDirection(v.root.matrixWorld);
    const leg = left ? tpLegL : tpLegR, knee = left ? tpKneeL : tpKneeR;
    solveLimb(leg, knee, down, 0.36, target, bend);
  }
  tpRig.visible = true;
}

export function poseBikeHands(v, camera, fpLeft, fpRight) {
  v.root.position.set(v.x, v.y, v.z);
  v.root.rotation.set(v.pitch || 0, v.yaw, v.roll || 0, 'YXZ');
  v.root.updateWorldMatrix(true, false);
  camera.updateMatrixWorld(true);
  for (const [side, arm] of [[-1, fpLeft], [1, fpRight]]) {
    target.set(-side * 0.30, 1.20, 0.38);
    v.root.localToWorld(target);
    camera.worldToLocal(target);
    if (target.z > -0.08 || target.lengthSq() > 2.25) {
      arm.pivot.visible = false;
      continue;
    }
    const shoulder = new THREE.Vector3(side * 0.24, -0.27, 0.04);
    d.subVectors(target, shoulder);
    const distance = d.length();
    arm.pivot.position.copy(shoulder);
    arm.pivot.quaternion.setFromUnitVectors(forward, d.normalize());
    arm.pivot.scale.set(1, 1, distance / Math.abs(arm.fist.position.z - 0.07));
    arm.pivot.visible = true;
  }
}
