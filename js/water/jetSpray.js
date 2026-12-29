import * as THREE from 'three';
import { shaderMaterial } from './gpu.js';

// One static batch of curved sheets. The narrow outer strips break up into
// streaks while the center stays connected to the pump at every frame rate.
export function createJetSpray(scene) {
  const geometry = new THREE.PlaneGeometry(1, 1, 1, 28);
  const strips = 52;
  const batch = new THREE.InstancedBufferGeometry().copy(geometry);
  const seeds = new Float32Array(strips * 3);
  for (let i = 0; i < strips; i++) {
    seeds[3*i] = i / strips;
    seeds[3*i+1] = Math.random();
    seeds[3*i+2] = Math.random();
  }
  batch.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 3));
  batch.instanceCount = strips;
  const uniforms = { time: {value: 0}, power: {value: 0} };
  const material = shaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `
      attribute vec3 seed;
      uniform float time, power;
      varying vec4 flow;
      varying float visibility;
      void main() {
        float t = uv.y;
        float core = 1.0 - step(.23, seed.x);
        float mist = step(.72, seed.x);
        float spread = mix(.12, 1.15, seed.x) + mist * 1.4;
        float angle = seed.x * 39.27;
        float height = (.45 + 1.75 * power) *
          mix(.48 + .67 * seed.z, .89 + .16 * seed.z, core) * (1. - .69 * mist);
        float range = (3. + 4.2 * power) * (.69 + .50 * seed.y + .1 * core);
        float phase = t * 21. - time * 25. + angle;
        vec3 p = vec3((seed.y - .5) * spread * t * 2.,
          height * 4. * t * (1. - t), -range * t);
        p.x += sin(phase) * t * (.017 + .045 * seed.x);
        p.y += cos(phase * 1.4) * .055 * t;
        float width = mix(.024 + .072 * seed.z, .135, core) * (.45 + 2.2 * t);
        p.xy += vec2(cos(angle), sin(angle)) * width * position.x * 2.;
        flow = vec4(uv, seed.x, seed.z);
        vec4 view = modelViewMatrix * vec4(p, 1.);
        visibility = smoothstep(.18, .95, -view.z);
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      uniform float time, power;
      varying vec4 flow;
      varying float visibility;
      void main() {
        float t = flow.y;
        float edge = 1. - abs(flow.x * 2. - 1.);
        float phase = (t - time * .94) * (76. + 105. * flow.w) + flow.z * 150.;
        phase += sin(flow.x * 18. + phase * .24) * 1.8;
        float ripple = .5 + .32 * sin(phase) + .18 * sin(phase * 2.39);
        float gaps = mix(.13, 1., smoothstep(.32, .65, ripple));
        float breakup = smoothstep(.06, .62, t + flow.z * .52);
        float alpha = visibility * edge * mix(.74, gaps, breakup) * (1. - smoothstep(.74, 1., t));
        vec3 col = mix(vec3(.12,.53,.68), vec3(.93,.99,1.), .32 + .68 * ripple);
        gl_FragColor = vec4(col, alpha * smoothstep(0., .18, power));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  material.forceSinglePass = true;
  const plume = new THREE.Mesh(batch, material);
  plume.frustumCulled = false;
  plume.visible = false;
  plume.renderOrder = 50;
  scene.add(plume);
  return {
    update(dt, ski, surface, riding) {
      plume.visible = riding && ski.speed > .8;
      if (!plume.visible) return;
      uniforms.time.value = (uniforms.time.value + dt) % 4096;
      uniforms.power.value = Math.min(1.35, ski.speed / 21);
      ski.model.jetNozzlePivot.localToWorld(plume.position.set(0, 0, -.202));
      plume.position.y = Math.max(surface + .015, plume.position.y);
      plume.rotation.y = ski.yaw - ski.steer * .32;
    },
    dispose() {
      scene.remove(plume);
      batch.dispose();
      material.dispose();
    }
  };
}
