import * as THREE from 'three';

const clamp = x => Math.min(1, Math.max(0, x));
const smooth = x => x * x * (3 - 2 * x);
const halfPi = Math.PI / 2;

// Local terminal coordinates. Four 40-second slots share the inner runway.
// Each flight returns between departures, rolling to its own turnoff.
export function fly(plane, gate, t) {
  const dir = -Math.sign(gate);
  const stand = gate;
  const turn = stand - dir * 20;
  let x = 206, y = 0, z = turn, yaw = dir * halfPi, pitch = 0, bank = 0;
  if (t < 52 || t >= 116) {
    const u = clamp((t < 52 ? t - 38 : 130 - t) / 14);
    const distance = smooth(u) * (26.6 + 20 * halfPi);
    const angle = Math.max(0, distance - 26.6) / 20;
    x = 159.4 + Math.min(26.6, distance) + 20 * Math.sin(angle);
    z = stand - dir * 20 * (1 - Math.cos(angle));
    yaw = dir * angle;
  } else if (t < 60) {
    const u = (t - 52) / 8;
    z += (dir * 94 - turn) * u * u;
    pitch = 0.14 * smooth(clamp((u - 0.85) / 0.15));
  } else if (t < 108) {
    const a = (t - 60) * Math.PI / 24;
    const s = Math.sin(a), c = Math.cos(a);
    // A full circuit with level wings at touchdown and rotation.
    x -= dir * 330 * (1 - c);
    z = dir * (116 * Math.cos(a / 2) - 22 + 390 * s);
    y = 118 * (1 - c) + 84 * Math.sin(a / 2);
    yaw = Math.atan2(dir * (390 * c - 58 * Math.sin(a / 2)), dir * 330 * s);
    pitch = 0.14 * Math.cos(a / 2) + 0.18 * s;
    bank = 0.32 * smooth(clamp((1 - c) * 3));
  } else {
    const u = (116 - t) / 8;
    z += (-dir * 138 - turn) * u * u;
    pitch = -0.14 * smooth(clamp((u - 0.85) / 0.15));
  }
  plane.position.set(x, y, z);
  plane.rotation.set(bank, yaw, -pitch, 'YZX');
  return t < 29 ? 'BOARDING' : t < 38 ? 'FINAL CALL' : t < 60 ? 'TAXIING'
    : t < 108 ? 'DEPARTED' : t < 130 ? 'ARRIVING' : 'ON TIME';
}
// One reusable instance buffer for the single active boarding group.
export function passengerPool(parent) {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(),
    new THREE.MeshStandardMaterial(), 12 * 9);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.userData.dynamic = true;
  parent.add(mesh);
  const part = new THREE.Object3D(), tint = new THREE.Color();
  const coats = [0x2576b9, 0xef9354, 0x387e70, 0xcd4963, 0x49398c];
  const skins = [0xb87952, 0xe1ad83, 0x805036];
  let count = 0;
  function box(x,y,z,w,h,d,color,angle=0) {
    part.position.set(x,y,z);
    part.scale.set(w,h,d);
    part.rotation.z = angle;
    part.updateMatrix();
    mesh.setMatrixAt(count, part.matrix);
    mesh.setColorAt(count++, tint.setHex(color));
  }
  return {
    board(gate, time, index) {
      for (let i = 0; i < 12; i++) {
        const walk = (time - i * 1.38) * 1.8;
        if (walk < 0 || walk > 39.2) continue;
        const x = 126.8 + Math.min(20.9, Math.max(0, walk - 15.7));
        const z = gate + Math.min(3.7, walk - 12) - Math.max(0, walk - 36.6);
        const step = Math.sin(walk * 4.6);
        const y = 0.1 + 2.15 * clamp((walk - 3.5) / 6) + Math.abs(step) * 0.045;
        const dx = walk < 15.7 ? 0 : walk < 36.6 ? 1 : 0;
        const dz = dx ? 0 : walk < 15.7 ? 1 : -1;
        const coat = coats[(i + index) % coats.length];
        box(x,y+1.06,z,0.4,0.63,0.4,coat);
        box(x,y+1.54,z,0.31,0.34,0.31,skins[i%3]);
        box(x,y+1.71,z,0.33,0.11,0.33,0x312526);
        for (let side = -1; side <= 1; side += 2) {
          const stride = step * side * 0.15;
          const lx = x + dx*stride - dz*side*0.11;
          const lz = z + dz*stride + dx*side*0.11;
          box(lx,y+0.44,lz,0.16,0.68,0.16,0x27364a,dx*stride*2);
          box(lx+dx*stride,y+0.09,lz+dz*stride,0.19,0.15,0.19,0x121921);
          box(x-dz*side*0.27-dx*stride,y+1,z+dx*side*0.27-dz*stride,0.13,0.56,0.13,coat,-dx*stride*2);
        }
      }
    },
    flush() {
      mesh.count = count;
      mesh.visible = count > 0;
      if (count) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
      }
      count = 0;
    },
    dispose() {
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  };
}
