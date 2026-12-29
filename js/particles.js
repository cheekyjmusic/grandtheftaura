import * as THREE from 'three';
import { effectMaterial } from './gpuAtmosphere.js';
import { particleNodes } from './gpuParticles.js';

// Quads stay camera-facing even when the emitter is banked or pitched.
function batch(count, motion, uniforms = {}, jet = false) {
  const geometry = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry();
  geometry.index = quad.index;
  geometry.attributes = quad.attributes;
  geometry.instanceCount = count;
  const material = effectMaterial(particleNodes, {
    uniforms, transparent: true, depthWrite: false,
    vertexShader: `
      varying vec4 tint;
      varying vec2 coord;
      varying float softness;
      ${motion}
      void main() {
        vec3 center;
        vec2 extent;
        simulate(center, extent);
        coord = uv * 2.0 - 1.0;
        vec4 view = modelViewMatrix * vec4(center, 1.0);
        view.xy += position.xy * extent * length(modelMatrix[0].xyz);
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      varying vec4 tint;
      varying vec2 coord;
      varying float softness;
      void main() {
        float r2 = dot(coord, coord);
        float mask = 1.0 - smoothstep(softness, 1.0, r2);
        gl_FragColor = vec4(tint.rgb, tint.a * mask);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }, jet);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.studioSelectable = false;
  return mesh;
}

// Staggered cycles keep persistent fire and exhaust attached to moving models.
// Only time, throttle and tint change on the CPU.
export function createPlume(jet) {
  const mesh = batch(jet ? 36 : 56, `
    uniform float clockTime, power, blue;
    uniform vec3 jetColor;
    void simulate(out vec3 center, out vec2 extent) {
      float id = float(gl_InstanceID);
      float seed = fract(id * 0.618034);
      float phase = id * 2.4;
      vec2 radial = vec2(cos(phase), sin(phase));
      softness = 0.0;
      #ifdef EXHAUST
        float age = fract(clockTime * (3.8 + seed) + id / 36.0);
        center = vec3(radial * (0.12 + 0.09 * seed) * (1.0 - age), -age * power * 3.7);
        extent = vec2((0.66 - 0.42 * age) * (0.75 + 0.25 * power));
        vec3 hot = mix(vec3(3.0, 0.49, 0.05), vec3(0.08, 0.65, 3.0), blue);
        tint = vec4(mix(vec3(3.2, 2.5, 1.8), hot, smoothstep(0.0, 0.45, age)),
                    (1.0 - age) * 0.46);
        if (dot(jetColor, jetColor) > 0.0) {
          tint = vec4(jetColor + vec3(.14 * (1.0 - smoothstep(.0, .22, age))), (1.0 - age) * .18);
        }
      #else
        bool smoke = id < 14.0;
        bool ember = id >= 50.0;
        float age = fract(clockTime * (smoke ? 0.43 : 1.55 + seed) + seed);
        vec2 offset = radial * (0.08 + 0.23 * seed);
        if (ember) {
          age = fract(clockTime * (0.72 + seed * 0.5) + seed);
          offset += age * vec2(0.25 + 0.16 * sin(phase + age * 7.0), -0.14);
          center = vec3(offset.x, 0.28 + age * (1.1 + seed), offset.y);
          extent = vec2(0.026, 0.068) * (1.0 - 0.65 * age);
          tint = vec4(4.0, 0.88, 0.065, 1.0 - age);
        } else if (smoke) {
          offset += vec2(0.42, -0.25) * age + sin(phase + age * 5.0) * age * 0.19;
          center = vec3(offset.x, 0.4 + age * 1.95, offset.y);
          extent = vec2(0.35 + age * 0.95);
          tint = vec4(vec3(0.115, 0.105, 0.095), 0.2 * sin(age * 3.14159));
        } else {
          float curl = sin(clockTime * 9.0 - age * 5.0 + floor(seed * 3.0));
          offset *= 1.0 - 0.68 * age;
          offset += age * vec2(0.13 + 0.11 * curl, -0.08 + 0.06 * sin(phase + age * 8.0));
          center = vec3(offset.x, age * (0.52 + seed * 0.58 + 0.09 * curl), offset.y);
          extent = vec2(0.31 * (1.0 - 0.82 * age), 0.51 * (1.0 - 0.54 * age));
          vec3 heat = mix(vec3(4.2, 2.6, 0.72), vec3(3.0, 0.48, 0.018), smoothstep(0.0, 0.48, age));
          heat = mix(heat, vec3(0.92, 0.035, 0.004), smoothstep(0.4, 1.0, age));
          tint = vec4(heat, (1.0 - age * age) * 0.74);
        }
      #endif
    }`, { clockTime: { value: 0 }, power: { value: 0 }, blue: { value: 0 }, jetColor: { value: new THREE.Color(0) } }, jet);
  if (jet) {
    if (!mesh.material.isNodeMaterial) mesh.material.defines.EXHAUST = 1;
    mesh.userData.slot = 'exhaust';
  }
  mesh.visible = !jet;
  mesh.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), jet ? 6 : 3.2);
  return mesh;
}

const CAPACITY = 768;
const smokeColors = new Set([0x1f2937, 0x9ca3af, 0xcbd5e1, 0x64748b]);
const sparkColors = new Set([0xfbbf24, 0xfacc15, 0xffca5c]);

export function createBurstPool(parent) {
  const mesh = batch(0, `
    attribute vec4 locationSize, colorAlpha;
    attribute vec2 shape;
    void simulate(out vec3 center, out vec2 extent) {
      center = locationSize.xyz;
      extent = locationSize.w * vec2(1.0, shape.x);
      tint = colorAlpha;
      softness = shape.y;
    }`);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.userData.persistentFX = true;
  parent.add(mesh);
  const data = new THREE.InstancedInterleavedBuffer(new Float32Array(CAPACITY * 10), 10);
  data.setUsage(THREE.DynamicDrawUsage);
  for (const [name, size, offset] of [['locationSize',4,0], ['colorAlpha',4,4], ['shape',2,8]]) {
    mesh.geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(data, size, offset));
  }
  const pool = Array.from({length: CAPACITY}, () => ({ color: new THREE.Color() }));
  let live = 0, cursor = 0;

  function spawn(x, y, z, hex, count = 10, speed = 5.5, type) {
    const smallSmoke = type === 'smallSmoke';
    const tireSmoke = type === 'tireSmoke';
    const smoke = tireSmoke || smallSmoke || type === 'smoke' || smokeColors.has(hex);
    const fire = hex === 0xf97316;
    const spark = sparkColors.has(hex);
    const drop = hex === 0xb91c1c || hex === 0x991b1b;
    for (let i = 0; i < Math.min(count, CAPACITY); i++) {
      const p = pool[live < CAPACITY ? live++ : cursor++ % CAPACITY];
      p.x = x; p.y = y; p.z = z;
      const spread = speed * (smoke ? 0.36 : 1);
      p.dx = (Math.random() - 0.5) * spread;
      p.dz = (Math.random() - 0.5) * spread;
      p.dy = smallSmoke ? .25 + Math.random() * .18 : smoke ? 0.65 + Math.random() : Math.random() * speed * 0.8 + 1.1;
      p.gravity = smoke ? -0.25 : fire ? 3 : 14;
      p.remaining = p.life = (tireSmoke ? 0.65 : smoke ? 1.25 : fire ? 0.38 : 0.55) * (0.75 + Math.random() * 0.5);
      p.color.setHex(hex).multiplyScalar(spark || fire ? 2.2 : 1);
      p.size = smallSmoke ? .07 : smoke ? 0.45 : fire ? 0.32 : drop || spark ? 0.058 : 0.13;
      p.aspect = spark ? 2.6 : drop || fire ? 1.45 : 1;
      p.softness = smoke || fire ? 0 : 0.49;
      if (tireSmoke) {
        p.size = 1.18 + Math.random() * 0.25;
        p.aspect = 0.58 + Math.random() * 0.18;
        p.dy *= 0.65;
      }
      p.tireSmoke = tireSmoke;
      p.smoke = smoke;
      p.fire = fire;
    }
  }

  function update(dt) {
    let i = 0;
    while (i < live) {
      const p = pool[i];
      p.remaining -= dt;
      if (p.remaining <= 0) {
        pool[i] = pool[--live];
        pool[live] = p;
        continue;
      }
      p.dy -= p.gravity * dt;
      p.x += p.dx * dt; p.y += p.dy * dt; p.z += p.dz * dt;
      const fade = p.remaining / p.life;
      const offset = i++ * data.stride;
      const a = data.array;
      a[offset] = p.x; a[offset + 1] = p.y; a[offset + 2] = p.z;
      a[offset + 3] = p.size * (p.tireSmoke ? 2.1 - 1.1 * fade : p.smoke ? 3 - 2 * fade : 0.35 + fade);
      if (p.fire) {
        a[offset + 4] = 0.9 + 2.8 * fade;
        a[offset + 5] = 0.04 + 1.85 * fade * fade;
        a[offset + 6] = 0.32 * fade * fade * fade;
      } else p.color.toArray(a, offset + 4);
      a[offset + 7] = p.smoke ? (p.tireSmoke ? 0.21 : 0.26) * fade : Math.min(1, fade * 2);
      a[offset + 8] = p.aspect;
      a[offset + 9] = p.softness;
    }
    mesh.geometry.instanceCount = live;
    mesh.visible = live > 0;
    if (live) {
      data.clearUpdateRanges();
      data.addUpdateRange(0, live * data.stride);
      data.needsUpdate = true;
    }
  }
  return { spawn, update };
}
