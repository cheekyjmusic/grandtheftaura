import * as THREE from 'three';
import { itemModel } from './itemModels.js';

const target = new THREE.Vector3();
const offset = new THREE.Vector3();
const upper = new THREE.Vector3();
const lower = new THREE.Vector3();

// Solve in torso space, bending the elbow out toward the player's right.
function reachGrip(kit, shoulder, elbow, hand) {
  shoulder.parent.worldToLocal(kit.localToWorld(target));
  target.sub(shoulder.position);
  const a = elbow.position.length(), b = hand.position.length();
  const d = THREE.MathUtils.clamp(target.length(), Math.abs(a-b)+.001, a+b-.001);
  const along = (a*a + d*d - b*b) / (2*d);
  target.normalize();
  offset.set(1,-.7,0);
  offset.addScaledVector(target,-offset.dot(target)).normalize();
  upper.copy(target).multiplyScalar(along).addScaledVector(offset,Math.sqrt(Math.max(0,a*a-along*along)));
  lower.copy(target).multiplyScalar(d).sub(upper).normalize();
  shoulder.quaternion.setFromUnitVectors(offset.copy(elbow.position).normalize(),upper.normalize());
  elbow.quaternion.setFromUnitVectors(offset.copy(hand.position).normalize(),lower);
  elbow.quaternion.premultiply(shoulder.quaternion.clone().invert());
}
let kit, lid, pull, syringe, plunger;
const hidden = new Map();

export function resetTreatmentPose() {
  kit?.removeFromParent();
  for (const [object, visible] of hidden) object.visible = visible;
  hidden.clear();
}

export function poseTreatment(t, root, left, right, rig, weapon, held) {
  if (!kit) {
    kit = itemModel('medkit');
    if (!kit) return;
    lid = kit.getObjectByName('KitLid');
    pull = kit.getObjectByName('Pull');
    syringe = kit.getObjectByName('Syringe');
    plunger = kit.getObjectByName('Plunger');
  }
  if (!lid || !pull || !syringe || !plunger) return;
  for (const obj of [left.itemMount, right.itemMount, weapon, held]) {
    if (!obj) continue;
    hidden.set(obj, obj.visible);
    obj.visible = false;
  }
  const phase = (a,b) => THREE.MathUtils.smoothstep(t,a,b);
  const raise = phase(0,.3) - phase(2.25,2.55);
  const unzip = phase(.3,.75);
  const open = phase(.71,1.06);
  const grasp = phase(1,1.22);
  const lift = phase(1.22,1.53);
  const reach = phase(1.55,1.76);
  const press = phase(1.76,1.94);
  const withdraw = phase(2,2.24);
  pull.position.x = .088 - .176 * unzip;
  lid.rotation.x = -1.65 * open;
  syringe.visible = t >= 1.04;
  syringe.position.set(.049 * reach + .09 * withdraw,
    .025 + .175 * lift - .275 * reach + .12 * withdraw, .175 * phase(1.36,1.6));
  syringe.rotation.set(Math.PI/2 * (1-lift), 0, -1.12 * reach);
  plunger.position.y = .064 - .032 * press;

  // Follow the zipper, then switch the grip to the barrel.
  target.copy(pull.position);
  target.y += .037 + .07 * open;
  target.z -= .13 * open;
  target.lerp(syringe.position, grasp);
  if (rig) {
    const {tpArmL, tpArmR, tpElbowL, tpElbowR} = rig;
    tpArmL.rotation.set(.63,-.22,-.12);
    tpElbowL.rotation.set(.94,0,0);


    tpElbowL.add(kit);
    kit.rotation.x = -1.57;
    kit.position.set(.04,-.33,-.095 + .22 * (1-raise));
    reachGrip(kit,tpArmR,tpElbowR,rig.tpHandR);
    return;
  }
  root.add(kit);
  kit.rotation.x = 0;
  kit.position.set(-.105,-.45 + .29 * raise,-.65);
  target.add(kit.position);
  // Solve each pivot from the fist offset for either sleeve length.
  function place(arm,x,y,z,pitch,yaw) {
    arm.pivot.rotation.set(pitch,yaw,0);
    arm.pivot.position.copy(arm.fist.position).applyQuaternion(arm.pivot.quaternion)
      .negate().add(offset.set(x,y,z));
  }
  place(left,kit.position.x,kit.position.y-.091,kit.position.z+.055,.18,-.18);
  place(right,target.x+.22*(1-raise),target.y,target.z,.25,.56);
}

