// Half-resolution raymarched cloud layer that the jet can climb into.
import * as THREE from 'three';
import { TSL } from './gpu.js';
import { sunLight, hemiLight, SUN_OFFSET } from './engine.js';
import { weatherUniforms } from './weather.js';
import { airUniforms, airFogUniforms } from './renderDistance.js';

export const BASE = 430, TOP = 680;

export function noiseTexture(n = 32) {
  const data = new Uint8Array(n * n * n);
  for (let i = 0, s = 7; i < data.length; i++) data[i] = (s = (s * 16807) % 2147483647) & 255;
  const t = new THREE.Data3DTexture(data, n, n, n);
  t.format = THREE.RedFormat;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

export function createClouds(camera, depthTexture) {
  const { Fn, If, Loop, uniform, texture, texture3D, uv, vec2, vec3, vec4, float, mix, smoothstep } = TSL;
  const noise = noiseTexture();
  const u = {
    pos: uniform(new THREE.Vector3()), right: uniform(new THREE.Vector3()), up: uniform(new THREE.Vector3()),
    back: uniform(new THREE.Vector3()), ray: uniform(new THREE.Vector4()), depth: uniform(new THREE.Vector2()),
    sunDir: uniform(SUN_OFFSET.clone().normalize()), sun: uniform(new THREE.Color()), sky: uniform(new THREE.Color()),
    haze: uniform(new THREE.Color()), cover: uniform(.34), radius: uniform(1200), drift: uniform(0), day: uniform(1)
  };
  // Three octaves of one small tiling volume.
  const density = p => {
    const q = p.add(vec3(u.drift, 0, u.drift.mul(.4)));
    const at = s => texture3D(noise, q.div(s)).level(0).r;
    const edge = mix(float(.66), float(.40), u.cover);
    // Skip finer octaves where they cannot reach the cloud threshold.
    const shape = at(3900).mul(.62).toVar();
    If(shape.add(.38).greaterThan(edge), () => {
      shape.addAssign(at(1300).mul(.26));
      If(shape.add(.12).greaterThan(edge), () => { shape.addAssign(at(430).mul(.12)); });
    });
    const h = p.y.sub(BASE).div(TOP - BASE);
    const profile = smoothstep(0, .18, h).mul(smoothstep(.5, 1, h).oneMinus());
    return smoothstep(edge, edge.add(.14), shape).mul(profile);
  };
  const march = Fn(() => {
    const ndc = vec2(uv().x.mul(2).sub(1), float(1).sub(uv().y.mul(2)));
    const local = vec2(ndc.x.mul(u.ray.x).add(u.ray.z), ndc.y.mul(u.ray.y).add(u.ray.w));
    const world = u.right.mul(local.x).add(u.up.mul(local.y)).sub(u.back);
    const len = world.length();
    const dir = world.div(len);
    const raw = texture(depthTexture, uv()).level(0).r;
    const scene = raw.greaterThanEqual(.99999).select(float(9000), u.depth.x.div(raw.mul(u.depth.y).oneMinus()).mul(len));
    const dy = dir.y.abs().max(.0005).mul(dir.y.greaterThanEqual(0).select(1, -1));
    const a = float(BASE).sub(u.pos.y).div(dy), b = float(TOP).sub(u.pos.y).div(dy);
    const start = a.min(b).max(0), end = a.max(b).min(scene).min(5000);
    const color = vec3(0).toVar(), clear = float(1).toVar();
    const jitter = TSL.screenCoordinate.dot(vec2(.06711056, .00583715)).fract().mul(52.9829189).fract();
    const step = float(9).toVar(), t = start.add(jitter.mul(9)).toVar();
    If(end.greaterThan(start), () => {
      Loop(40, () => {
        If(t.lessThan(end).and(clear.greaterThan(.03)), () => {
          const p = u.pos.add(dir.mul(t)).toVar();
          const d = density(p).toVar();
          If(d.greaterThan(.01), () => {
            const lit = density(p.add(u.sunDir.mul(70))).mul(-1.3).add(1).clamp(0, 1);
            const forward = dir.dot(u.sunDir).max(0).pow(6).mul(.5);
            const shade = u.sky.mul(.62).add(u.sun.mul(lit.mul(.62).add(forward.mul(lit))));
            const alpha = d.mul(step).mul(-.028).exp().oneMinus();
            const fade = smoothstep(2600, 5000, t).oneMinus();
            color.addAssign(shade.mul(u.day).mul(alpha).mul(clear).mul(fade));
            clear.mulAssign(alpha.mul(fade).oneMinus());
          });
          t.addAssign(step);
          step.mulAssign(1.1);
        });
      });
    });
    // Aerial perspective: a light blue veil and sun scatter, without thicker fog.
    // Builds from the camera outward and melts into the sky at the draw limit.
    const near = scene.div(u.radius), n2 = near.mul(near), n4 = n2.mul(n2);
    const thick = scene.div(-700).exp().oneMinus().mul(n4.mul(n4).mul(-5).exp());
    const veil = raw.lessThan(.99999).select(thick, float(0)).mul(.14);
    const scatter = dir.dot(u.sunDir).max(0).pow(10).mul(scene.div(-300).exp().oneMinus()).mul(.09);
    const out = color.add(u.haze.mul(veil).mul(clear)).add(u.sun.mul(scatter).mul(u.day));
    return vec4(out, clear.mul(veil.oneMinus()));
  });
  const material = new THREE.NodeMaterial();
  material.depthWrite = material.depthTest = material.fog = false;
  material.fragmentNode = march();
  const quad = new THREE.QuadMesh(material);
  const target = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  return {
    texture: target.texture,
    setSize(w, h) { target.setSize(Math.ceil(w / 2), Math.ceil(h / 2)); },
    render(renderer) {
      camera.updateMatrixWorld();
      const e = camera.matrixWorld.elements, P = camera.projectionMatrix.elements;
      u.pos.value.setFromMatrixPosition(camera.matrixWorld);
      u.right.value.set(e[0], e[1], e[2]);
      u.up.value.set(e[4], e[5], e[6]);
      u.back.value.set(e[8], e[9], e[10]);
      u.ray.value.set(1 / P[0], 1 / P[5], P[8] / P[0], P[9] / P[5]);
      u.radius.value = airFogUniforms.uRDFade.value.y;
      u.depth.value.set(camera.near, 1 - camera.near / camera.far);
      u.sun.value.copy(sunLight.color).multiplyScalar(Math.min(1.3, sunLight.intensity * .5));
      u.sky.value.copy(hemiLight.color).multiplyScalar(.9);
      u.haze.value.copy(airUniforms.uAirColor.value).lerp(u.sky.value, .45);
      u.day.value = .12 + .88 * airUniforms.uAirDay.value;
      u.cover.value = weatherUniforms.uCloudCover.value;
      u.drift.value = (performance.now() * .006) % 3900000;
      renderer.setRenderTarget(target);
      quad.render(renderer);
    },
    dispose() { target.dispose(); material.dispose(); noise.dispose(); }
  };
}
