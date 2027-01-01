// Low-flight water effects: the parted trench uniform and a single-draw spray pool.
import * as THREE from 'three';

export const jetTrench = { value: new THREE.Vector4(0, 0, 0, 1) }; // x, z, heading
export const jetTrenchPower = { value: 0 };

const MAX = 2400;
const p = new Float32Array(MAX * 3), v = new Float32Array(MAX * 3);
const age = new Float32Array(MAX).fill(9), size = new Float32Array(MAX);
let mesh = null, next = 0, live = 0, carry = 0;
const dummy = new THREE.Object3D(), f = new THREE.Vector3(), r = new THREE.Vector3(), at = new THREE.Vector3();

function build(parent) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d'), grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.5, 'rgba(235,247,255,0.45)');
  grad.addColorStop(1, 'rgba(225,242,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, opacity: 0.75 }), MAX);
  mesh.frustumCulled = false;
  mesh.userData.noDetailCull = true;
  dummy.scale.setScalar(0);
  dummy.updateMatrix();
  for (let i = 0; i < MAX; i++) mesh.setMatrixAt(i, dummy.matrix);
  parent.add(mesh);
}

function emit(x, y, z, vx, vy, vz, s) {
  const i = next, j = i * 3;
  next = (next + 1) % MAX;
  p[j] = x; p[j + 1] = y; p[j + 2] = z;
  v[j] = vx; v[j + 1] = vy; v[j + 2] = vz;
  age[i] = 0; size[i] = s;
  live = 2;
}

export function skimJet(dt, pos, q, speed, sea, parent, burst) {
  const fast = THREE.MathUtils.smoothstep(speed, 65, 360);
  const shock = THREE.MathUtils.smoothstep(speed, 300, 355);
  const reach = 12 + 26 * fast + 48 * shock;
  const near = THREE.MathUtils.clamp(1 - (pos.y - sea - 1.5) / reach, 0, 1);
  const power = Math.sqrt(near) * (1 + 1.4 * fast + shock) * THREE.MathUtils.clamp((speed - 15) / 70, 0, 1);
  if (power <= 0.02) return;
  if (!mesh) build(parent);
  f.set(0, 0, 1).applyQuaternion(q);
  r.set(1, 0, 0).applyQuaternion(q);
  const len = Math.hypot(f.x, f.z) || 1, hx = f.x / len, hz = f.z / len;
  jetTrench.value.set(pos.x, pos.z, hx, hz);
  jetTrenchPower.value = Math.max(jetTrenchPower.value, power);
  burst(pos.x - hx * 6, pos.z - hz * 6, 2 + 2 * power, power, 2.5 * power);
  carry += dt * (380 + 90 * fast) * Math.sqrt(power);
  const drag = Math.min(speed * 0.18, 30);
  for (; carry >= 1; carry--) {
    const side = Math.random() < 0.5 ? -1 : 1, back = 3 + Math.random() * (9 + dt * speed) - 12 * shock;
    const out = side * (6 + Math.random() * 10) * power;
    emit(pos.x - hx * back + hz * side * 1.6, sea + 0.2, pos.z - hz * back - hx * side * 1.6,
      hz * out + hx * drag * Math.random(), (12 + Math.random() * 23) * power, -hx * out + hz * drag * Math.random(),
      (1 + Math.random() * 2) * (1 + power * 0.58));
  }
  // Wingtips slice their own sheets of water when they dip in.
  for (const side of [-1, 1]) {
    at.copy(pos).addScaledVector(r, side * 5.5);
    if (at.y > sea + 0.5) continue;
    burst(at.x, at.z, 1.4, 1, 2);
    for (let k = 0; k < 5; k++) {
      const t = Math.random() * dt * speed;
      emit(at.x - hx * t, sea + 0.1, at.z - hz * t, hx * drag + (Math.random() - 0.5) * 4,
        7 + Math.random() * 9, hz * drag + (Math.random() - 0.5) * 4, 0.6 + Math.random());
    }
  }
}

export function updateJetWake(dt, camera) {
  jetTrenchPower.value *= Math.exp(-dt * 2.5);
  if (!mesh || !live) return;
  let any = false;
  for (let i = 0; i < MAX; i++) {
    if (age[i] >= 9) continue;
    const j = i * 3;
    age[i] += dt;
    v[j + 1] -= 9.8 * dt;
    p[j] += v[j] * dt; p[j + 1] += v[j + 1] * dt; p[j + 2] += v[j + 2] * dt;
    const dead = age[i] > 2.2 || p[j + 1] < -0.5;
    if (dead) age[i] = 9;
    dummy.position.set(p[j], p[j + 1], p[j + 2]);
    dummy.quaternion.copy(camera.quaternion);
    dummy.scale.setScalar(dead ? 0 : size[i] * (0.5 + age[i] * 1.6) * Math.min(1, (2.2 - age[i]) * 1.5));
    dummy.scale.y *= 1 + Math.min(2.5, Math.abs(v[j + 1]) * 0.03);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    any = true;
  }
  if (!any) live--;
  mesh.visible = any;
  mesh.instanceMatrix.needsUpdate = true;
}
