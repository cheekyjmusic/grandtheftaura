import * as THREE from 'three';

// One draw call. Droplets stay in world space as the stern turns away.
export function createJetSpray(scene) {
  const count = 192;
  const xyz = new Float32Array(count * 3);
  const velocity = new Float32Array(count * 3);
  const life = new Float32Array(count);
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(xyz, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `
      void main() {
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * p;
        gl_PointSize = clamp(82.0 / max(0.1, -p.z), 1.0, 26.0);
      }`,
    fragmentShader: `
      void main() {
        vec2 d = gl_PointCoord * 2.0 - 1.0;
        gl_FragColor = vec4(0.78, 0.94, 1.0, 0.72 * (1.0 - smoothstep(0.05, 1.0, dot(d,d))));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.visible = false;
  points.renderOrder = 50;
  scene.add(points);
  let live = 0, budget = 0;
  return {
    update(dt, ski, surface, riding) {
      const power = riding ? Math.min(1, Math.max(0, (ski.speed - 0.8) / 16)) : 0;
      if (!power && !live) return;
      for (let i = live - 1; i >= 0; i--) {
        const j = i * 3;
        life[i] -= dt;
        if (life[i] <= 0) {
          life[i] = life[--live];
          xyz.copyWithin(j, live * 3, live * 3 + 3);
          velocity.copyWithin(j, live * 3, live * 3 + 3);
          continue;
        }
        velocity[j+1] -= 12 * dt;
        for (let k = j; k < j + 3; k++) xyz[k] += velocity[k] * dt;
      }
      budget += power * dt * 300;
      const sx = Math.sin(ski.yaw), sz = Math.cos(ski.yaw);
      while (budget >= 1 && live < count) {
        budget--;
        const j = live * 3;
        const side = (Math.random() - 0.5) * 2;
        const out = side * (1 + 3 * power);
        const back = 1 + Math.random() * 5 * power;
        xyz[j] = ski.x - sx * 1.48 + sz * side * 0.32;
        xyz[j+1] = surface + 0.12;
        xyz[j+2] = ski.z - sz * 1.48 - sx * side * 0.32;
        velocity[j] = sz * out - sx * back;
        velocity[j+1] = 0.9 + power * (1 + 2.8 * Math.random());
        velocity[j+2] = -sx * out - sz * back;
        life[live++] = velocity[j+1] / 6;
      }
      budget %= 1;
      points.visible = live > 0;
      geometry.setDrawRange(0, live);
      position.needsUpdate = true;
    },
    dispose() {
      scene.remove(points);
      geometry.dispose();
      material.dispose();
    }
  };
}
