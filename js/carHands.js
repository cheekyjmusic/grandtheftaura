import * as THREE from 'three';

export const driverPitch = -.17;
export function hasCarCabin(v) {
  return v?.steeringPivot && !v.isBus && !v.isSemiTruck && !v.isMotorcycle && !v.isTank;
}

const smooth = THREE.MathUtils.smoothstep;
const handle = new THREE.Vector3(), eye = new THREE.Vector3(), look = new THREE.Vector3();
const target = new THREE.Vector3(), shoulder = new THREE.Vector3(), direction = new THREE.Vector3();
const forward = new THREE.Vector3(0, 0, -1);
const facing = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
const rotation = new THREE.Matrix4();

function handleWorld(v, anim, out = handle) {
  const door = anim.sideSign < 0 ? v.doorLeftPivot : v.doorRightPivot;
  if (!door) return null;
  const half = door.userData.damageHalfLength || 0.72;
  const height = v.isCoupe === false ? 0.25 : v.model === 'mustang' ? 0.155 : 0.2;
  return door.localToWorld(out.set(anim.sideSign * 0.035, height, -2 * half + 0.22));
}

// Use the same doorway path in reverse when climbing out. The eye stays
// behind the trailing edge until there is enough clearance to duck inside.
export function boardingCamera(v, anim, camera, seat, eyeHeight) {
  const entering = anim.type === 'enter';
  const doorTime = entering ? anim.timer - anim.approachDuration : 0;
  const t = entering ? doorTime - (anim.pull?.offset || 0) : anim.timer / anim.duration;
  const approach = entering ? smooth(anim.timer / anim.approachDuration, 0, 1) : 1 - smooth(t, .81, 1);
  const sit = entering ? smooth(t, .27, .89) : 1 - smooth(t, .22, .72);
  const pull = entering ? smooth(doorTime, 0, .25) : 1 - smooth(t, .78, .98);
  const side = anim.sideSign;
  eye.set(side * (1.48 + .39 * pull), 0, (v.model === 'ambulance' ? 1.46 : -.61) - .26 * pull);
  v.root.localToWorld(eye);
  eye.y = anim.outsidePos.y + eyeHeight - .12;
  eye.lerp(seat, sit);
  eye.y -= Math.sin(sit * Math.PI) * .32;
  if (entering) camera.position.lerpVectors(anim.startCamPos, eye, approach);
  else camera.position.copy(eye).lerp(look.set(anim.exitSpot.x, anim.exitSpot.y + eyeHeight, anim.exitSpot.z), 1 - approach);

  // Aim slightly ahead of the latch so the view never flips straight down
  // as the handle sweeps past the player's shoulder.
  const door = side < 0 ? v.doorLeftPivot : v.doorRightPivot;
  const pitch = anim.seat === 0 ? driverPitch * sit : 0;
  look.set(Math.sin(v.yaw), Math.tan(pitch), Math.cos(v.yaw)).add(camera.position);
  if (door) {
    // Frame the closed latch and the opening together while the hand follows the moving panel.
    const aim = handle.set(door.position.x, door.position.y + .2, door.position.z - .87);
    if (!entering && t < .46) {
      const latch = 1 - smooth(t, .26, .46);
      aim.x -= side * .13 * latch;
      aim.z += .37 * latch;
    }
    v.chassis.localToWorld(aim);
    if (entering) {
      const track = smooth(doorTime, -.14, .08) * (1 - smooth(doorTime, .21, .44));
      aim.lerp(handleWorld(v, anim, target), track * .53);
    }
    const focus = entering ? 1 - smooth(t, .05, .56) : 1 - smooth(t, .26, .62) + smooth(t, .62, .78);
    look.lerp(aim, focus * approach * .86);
  }
  if (anim.pull) {
    const focus = smooth(doorTime, .12, .36) * (1 - smooth(t, -.12, .25));
    const grip = anim.pull.grip;
    eye.copy(grip).add(target.set(-Math.cos(v.yaw) * .76, .38, Math.sin(v.yaw) * .76));
    camera.position.lerp(eye, focus);
    look.lerp(grip, focus);
  }
  facing.setFromRotationMatrix(rotation.lookAt(camera.position, look, up));
  const turn = entering ? approach : smooth(t, 0, .16);
  camera.quaternion.slerpQuaternions(anim.startCamQuat, facing, turn);
}

export function placeArm(arm, side, point) {
  const pivot = arm.pivot;
  pivot.visible = point.z < -.055 && point.lengthSq() < 2.56;
  if (!pivot.visible) return;
  shoulder.set(side * .235, -.29, .045);
  direction.subVectors(point, shoulder);
  const length = direction.length();
  pivot.position.copy(shoulder);
  pivot.quaternion.setFromUnitVectors(forward, direction.normalize());
  const stretch = length / (.082 - arm.fist.position.z);
  pivot.scale.z = stretch;
  // Keep the hand itself at its authored size.
  arm.fist.scale.z = 1 / stretch;
  pivot.position.addScaledVector(direction, .082 * (stretch - 1));
}

export function poseCarHands(v, camera, left, right) {
  const a = v.entryAnim;
  const entering = a?.type === 'enter';
  const doorTime = entering ? a.timer - a.approachDuration : 0;
  const t = !a ? 1 : entering ? doorTime - (a.pull?.offset || 0) : a.timer / a.duration;
  const wheel = v.localSeat > 0 || !v.steeringPivot ? 0 : entering || !a ? smooth(t, .52, .96) : 1 - smooth(t, 0, .26);
  const reach = !a ? 0 : entering
    ? smooth(doorTime, -.25, 0) * (1 - smooth(doorTime, .19, .44))
    : smooth(t, .02, .17) * (1 - smooth(t, .31, .48));
  const grip = reach > 0 && handleWorld(v, a);
  camera.updateMatrixWorld(true);
  for (let side = -1; side <= 1; side += 2) {
    target.set(side * .24, -.285, -.49);
    if (wheel > 0) {
      const radius = v.model === 'mustang' ? .205 : .171;
      eye.set(-side * radius, .065, 0);
      v.steeringPivot.localToWorld(eye);
      target.lerp(camera.worldToLocal(eye), wheel);
    }
    if (side === 1 && grip) {
      if (!entering) {
        // Pull the inside latch, closer to the hinge than the exterior handle.
        const door = a.sideSign < 0 ? v.doorLeftPivot : v.doorRightPivot;
        door.localToWorld(grip.set(-a.sideSign * .16, .14, -.52));
      }
      target.lerp(camera.worldToLocal(grip), reach);
    }
    if (side === 1 && a?.pull?.contact) {
      target.lerp(camera.worldToLocal(eye.copy(a.pull.grip)), a.pull.contact);
    }
    placeArm(side < 0 ? left : right, side, target);
  }
}
