import * as THREE from 'three';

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
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: `
      uniform vec3 sun;
      uniform float light, clock;
      attribute vec3 beam;
      varying vec3 shaft;
      void main() {
        vec2 offset = mod(beam.xy * 36. - cameraPosition.xz + 18., 36.) - 18.;
        float phase = clock * .69 + beam.z * 68.;
        vec3 p = vec3(offset.x + .33 * sin(phase), 0., offset.y + .26 * cos(phase));
        vec3 slope = vec3(sun.x * .74, sqrt(max(.01, 1. - .5476 * dot(sun.xz,sun.xz))), sun.z * .74);
        float depth = 1. - uv.y;
        p -= slope * (depth * 26.);
        vec3 across = normalize(vec3(viewMatrix[0][0],0.,viewMatrix[2][0]) + vec3(.00001,0.,0.));
        p += across * position.x * (.28 + 1.38 * beam.z + depth * 1.7);
        float fade = 1. - smoothstep(11., 18., length(offset));
        shaft = vec3(uv.x, depth, fade * light * (.63 + .3 * sin(phase * 1.4)));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.);
      }`,
    fragmentShader: `
      varying vec3 shaft;
      void main() {
        float edge = 1. - abs(shaft.x * 2. - 1.);
        float fade = 1. - shaft.y;
        gl_FragColor = vec4(.44,.89,1., .23 * edge * edge * fade * fade * shaft.z);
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
