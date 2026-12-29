import * as THREE from 'three';
import { shaderMaterial } from './gpu.js';

// Depth-tested light shafts in a repeating, camera-local patch. Each beam
// keeps its world-space position until it fades out at the patch boundary.
export function createSunShafts(scene, direction) {
  const geometry = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry());
  const count = 80, data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    data[3*i] = (i * .618034) % 1;
    data[3*i+1] = (i * .414214) % 1;
    data[3*i+2] = (i * .732051) % 1;
  }
  geometry.setAttribute('beam', new THREE.InstancedBufferAttribute(data, 3));
  geometry.instanceCount = count;
  const uniforms = { sun: {value: direction}, light: {value: 0}, clock: {value: 0} };
  const material = shaderMaterial({
    uniforms, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: `
      uniform vec3 sun;
      uniform float light, clock;
      attribute vec3 beam;
      varying vec4 shaft;
      varying vec3 toEye;
      void main() {
        vec2 offset = mod(beam.xy * 36. - cameraPosition.xz + 18., 36.) - 18.;
        float phase = clock * .69 + beam.z * 68.;
        vec3 p = vec3(offset.x + .33 * sin(phase), 0., offset.y + .26 * cos(phase));
        vec3 slope = vec3(sun.x * .74, sqrt(max(.01, 1. - .5476 * dot(sun.xz,sun.xz))), sun.z * .74);
        float depth = 1. - uv.y;
        p -= slope * (depth * 26.);
        vec3 across = normalize(vec3(viewMatrix[0][0],0.,viewMatrix[2][0]) + vec3(.00001,0.,0.));
        // Leave room for scattered light to spread as it travels down.
        float width = 2.4 + 3.2 * beam.z + depth * 9.;
        p += across * position.x * width;
        float fade = 1. - smoothstep(11., 18., length(offset));
        // Interpolate physical offsets to avoid a diagonal seam on the tapered quad.
        shaft = vec4(position.x * width, width, depth, fade * light * (.63 + .3 * sin(phase * 1.4)));
        toEye = cameraPosition - (modelMatrix * vec4(p,1.)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
      }`,
    fragmentShader: `
      varying vec4 shaft;
      varying vec3 toEye;
      void main() {
        float x = 2. * shaft.x / shaft.y;
        float depth = shaft.z;
        float haze = exp(-3. * x*x);
        float scatter = mix(haze * haze * haze, haze, .65 + .35 * depth);
        scatter *= 1. - smoothstep(.65, 1., abs(x));
        float fade = smoothstep(0., .025, depth) * (1. - depth) * (1. - depth);
        fade *= smoothstep(.2, 1.6, length(toEye)) * exp(-.0021 * dot(toEye,toEye));
        gl_FragColor = vec4(.44,.89,1., .068 * scatter * fade * shaft.w);
      }`
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 48;
  scene.add(mesh);
  return {
    update(camera, surface, time, intensity) {
      mesh.visible = surface != null && intensity > .01;
      if (!mesh.visible) return;
      mesh.position.set(camera.position.x, surface, camera.position.z);
      uniforms.clock.value = time;
      uniforms.light.value = Math.min(1, intensity) * THREE.MathUtils.smoothstep(direction.y, 0, .28);
    },
    dispose() {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    }
  };
}
