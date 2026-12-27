import * as THREE from 'three';

// The export is in aircraft coordinates (+Z forward). Pivot each part at
// its attachment point so detached wings retain their aircraft-local pose.
function pivot(model, mesh, x, y, z) {
  const hinge = new THREE.Group();
  hinge.position.set(x, y, z);
  mesh.position.sub(hinge.position);
  hinge.add(mesh);
  model.add(hinge);
  return hinge;
}

export function rigFighter(model) {
  const part = name => {
    const mesh = model.getObjectByName(name);
    if (!mesh?.isMesh) throw new Error(`Missing fighter mesh ${name}`);
    return mesh;
  };
  const nozzles = part('Nozzles');
  const contract = nozzles.morphTargetDictionary?.Contract;
  if (contract == null) throw new Error('Missing nozzle morph');
  const doors = part('Doors');
  const front = pivot(model, part('GearFront'), 0, -0.12, 3.1);
  const lamp = part('Lamp');
  lamp.position.sub(front.position);
  front.add(lamp);
  const wings = {};
  const flaps = [];
  const mains = [];
  for (const side of [-1, 1]) {
    const suffix = side > 0 ? 'P' : 'N';
    const main = pivot(model, part('Gear' + suffix), side * 0.72, -0.23, -1.68);
    mains.push({ side, main });
    const inner = pivot(model, part('Inner' + suffix), side * 1.01, 0.59, -2.35);
    const outer = pivot(model, part('Outer' + suffix), side * 3.49, 0.5, -2.69);
    wings[side] = [part('Wing' + suffix), part('Stores' + suffix), inner, outer];
    // Follow the sweep and downward slope of each leading edge.
    flaps.push(
      { side, hinge: inner, axis: new THREE.Vector3(1, -0.04 * side, -0.14 * side).normalize() },
      { side, hinge: outer, axis: new THREE.Vector3(1, -0.055 * side, -0.13 * side).normalize() }
    );
  }
  let extension;
  let lastTime;
  function update(time, down, throttle, boost, roll = 0, yaw = 0, pitch = 0) {
    const dt = THREE.MathUtils.clamp(time - (lastTime ?? time), 0, 0.1);
    lastTime = time;
    for (const { side, hinge, axis } of flaps) {
      const angle = pitch * 0.16 - side * (roll * 0.48 + yaw * 0.24);
      hinge.quaternion.setFromAxisAngle(axis, THREE.MathUtils.clamp(angle, -0.55, 0.55));
    }
    nozzles.morphTargetInfluences[contract] = boost ? 0 : 1 - 0.84 * THREE.MathUtils.clamp(throttle, 0, 1);

    const target = down ? 1 : 0;
    extension ??= target;
    extension += THREE.MathUtils.clamp(target - extension, -dt * 1.3, dt * 1.3);
    const folded = 1 - THREE.MathUtils.smoothstep(extension, 0, 1);
    doors.visible = extension < 0.08;
    front.visible = extension > 0;
    front.rotation.x = folded * 1.48;
    for (const { main, side } of mains) {
      main.visible = extension > 0;
      main.rotation.z = -side * folded * 1.45;
      main.position.y = -0.21 + folded * 0.62;
    }
  }
  return { wings, update, hull: part('Hull'), canopy: part('Canopy'), interior: part('Interior') };
}
