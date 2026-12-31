import * as THREE from 'three';
import { TSL } from './gpu.js';
import { bloom } from '../vendor/webgpu/BloomNode.js';
import { fxaa } from '../vendor/webgpu/FXAANode.js';

import { createClouds } from './gpuClouds.js';
import { airUniforms } from './renderDistance.js';

const { uniform, texture, vec2, vec3, vec4, mix, smoothstep, Fn, If, uv } = TSL;

function contactAO(depth, u, z) {
  const d = u.uDepthParams;
  const metres = z.mul(d.z);
  const r = metres.reciprocal().mul(.18).clamp(1.5, 9);
  const step = r.mul(u.uPixel);
  const width = r.mul(metres);
  function horizon(offset, w) {
    const raw = depth.sample(uv().add(offset)).level(0).r;
    const dz = z.sub(d.x.div(raw.mul(d.y).oneMinus()));
    return dz.mul(w.mul(w).add(dz.mul(dz)).inverseSqrt()).mul(smoothstep(.35, 1.1, dz.abs()).oneMinus());
  }
  function pair(offset, w) {
    return horizon(offset, w).add(horizon(offset.negate(), w)).sub(.09).max(0);
  }
  const ao = TSL.float(1).toVar();
  If(z.lessThan(42), () => {
    const occ = pair(vec2(step.x, 0), width).add(pair(vec2(0, step.y), width)).toVar();
    If(d.w.greaterThan(.5), () => {
      occ.addAssign(pair(step.mul(.42), width.mul(.594)));
      occ.addAssign(pair(step.mul(vec2(-.42, .42)), width.mul(.594)));
      occ.mulAssign(.5);
    });
    ao.subAssign(occ.mul(.25).min(.42).mul(smoothstep(20, 42, z).oneMinus()));
  });
  return ao;
}

// Keep camera velocity and the shimmer model in the original bottom-up
// coordinates. WebGPU textures and QuadMesh UVs are top-down.
function gradedFrame(color, glow, depth, sky, u) {
  return Fn(() => {
    const coord = uv().flipY();
    const p = coord.sub(.5);
    const raw = depth.r;
    const d = u.uDepthParams;
    const z = d.x.div(raw.mul(d.y).oneMinus());
    const heat = u.uHeat;
    const center = coord.toVar();
    If(heat.x.greaterThan(.001), () => {
      const amount = heat.x.mul(smoothstep(22, 115, z)).mul(smoothstep(.07, .34, coord.y.sub(.44).abs()).oneMinus());
      const drift = coord.x.mul(31).sub(heat.y.mul(1.4));
      const ripple = coord.y.mul(183).add(drift.sin().mul(2)).add(heat.y.mul(3)).sin()
        .add(coord.y.mul(355).add(drift.mul(2)).sub(heat.y.mul(4)).sin().mul(.55));
      center.addAssign(vec2(drift.add(ripple).cos().mul(.00055), ripple.mul(.00185)).mul(amount));
    });
    const noise = TSL.screenCoordinate.dot(vec2(.06711056, .00583715)).fract().mul(52.9829189).fract().sub(.5);
    const read = at => color.sample(at.flipY()).level(0).rgb.add(glow.sample(at.flipY()).level(0).rgb).clamp(0, 10);
    const hdr = read(center).toVar();
    If(u.uMoving, () => {
      const ray = p.div(u.uFocal);
      const side = smoothstep(.14, .5, p.x.abs());
      const parallax = raw.lessThan(1).select(z.reciprocal().max(u.uMotion.z), 0);
      const delta = u.uTurn.cross(vec3(ray, -1)).add(u.uTravel.mul(parallax));
      const streak = delta.xy.add(ray.mul(delta.z)).mul(u.uFocal)
        .mul(smoothstep(.85, 2.8, z)).mul(smoothstep(.09, .42, p.length())).mul(side.mul(u.uMotion.x).add(1));
      const pixels = streak.div(u.uPixel).length();
      If(pixels.greaterThan(1), () => {
        const step = streak.mul(u.uMotion.w.min(u.uMotion.y.div(pixels))).mul(.25);
        const jitter = smoothstep(6, 16, pixels);
        const spread = smoothstep(5, 8, pixels);
        const taps = vec4(hdr, 1).toVar();
        function tap(offset, weight) {
          const at = center.add(offset);
          const sampleDepth = depth.sample(at.flipY()).level(0).r;
          const ratio = sampleDepth.mul(d.y).oneMinus().mul(z).div(d.x);
          const accept = smoothstep(.08, .24, ratio.sub(1).abs()).oneMinus();
          taps.addAssign(vec4(read(at), 1).mul(accept).mul(weight));
        }
        const inner = step.mul(spread.mul(-.35).add(1.35).add(noise.mul(jitter)));
        tap(inner, .85);
        tap(inner.negate(), .85);
        If(pixels.greaterThan(5), () => {
          const outer = step.mul(noise.fract().sub(.5).mul(jitter).add(2));
          tap(outer, spread.mul(.66));
          tap(outer.negate(), spread.mul(.66));
        });
        hdr.assign(mix(hdr, taps.rgb.div(taps.a), smoothstep(1, 3, pixels)));
      });
    });
    hdr.mulAssign(mix(contactAO(depth, u, z), 1, smoothstep(.9, 2, hdr.r.max(hdr.g).max(hdr.b))));
    // Cloud layer and haze fade out as the orbital view takes over.
    const air = mix(sky.sample(center.flipY()).level(0), vec4(0, 0, 0, 1), u.uSpace);
    hdr.assign(hdr.mul(air.a).add(air.rgb));
    If(u.uSun.z.greaterThan(.001), () => {
      const sun = u.uSun.xy, aspect = vec2(u.uPixel.y.div(u.uPixel.x), 1);
      const open = (x, y) => {
        const at = sun.add(vec2(x, y).mul(u.uPixel)).flipY();
        return depth.sample(at).level(0).r.greaterThanEqual(.99999).select(1, 0).mul(sky.sample(at).level(0).a);
      };
      const seen = open(0, 0).add(open(7, 0)).add(open(-7, 0)).add(open(0, 7)).add(open(0, -7)).mul(.2);
      const q = coord.sub(sun).mul(aspect), r = q.length();
      const core = r.mul(-45).exp().mul(2.2);
      const halo = r.mul(r).mul(70).add(1).reciprocal().mul(.22);
      const angle = TSL.atan(q.y, q.x);
      const rays = angle.mul(3).add(.35).cos().abs().pow(90).add(angle.mul(7).add(1.7).cos().abs().pow(160).mul(.5))
        .mul(r.mul(-8).exp()).mul(.7);
      const streak = q.y.abs().mul(-240).exp().mul(q.x.abs().mul(-4).exp()).mul(.18);
      const ghost = (k, size, tint) => smoothstep(size * .6, size,
        coord.sub(vec2(.5).add(vec2(.5).sub(sun).mul(k))).mul(aspect).length()).oneMinus().mul(tint);
      const ghosts = ghost(.45, .035, vec3(.018, .03, .022)).add(ghost(.9, .075, vec3(.01, .016, .034)))
        .add(ghost(1.35, .022, vec3(.045, .025, .012)));
      const glare = vec3(1, .86, .64).mul(core.add(halo).add(rays).add(streak).add(.018)).add(ghosts);
      hdr.addAssign(glare.mul(seen).mul(u.uSun.z));
    });
    const fall = smoothstep(.5, 1, p.length().mul(2)).max(.00001).pow(.45);
    hdr.mulAssign(fall.mul(u.uVigInt).mul(.7).oneMinus());
    hdr.assign(mix(hdr, vec3(.015, .02, .045), u.uAltitude));
    If(u.uWind.x.greaterThan(0), () => {
      const edge = p.x.abs().max(p.y.abs()).mul(2).max(.0001);
      const horizontal = p.x.abs().greaterThan(p.y.abs());
      const side = horizontal.select(p.x.greaterThan(0).select(0, 2), p.y.greaterThan(0).select(1, 3));
      const ray = horizontal.select(p.y, p.x).mul(2).div(edge);
      const lane = side.mul(2).add(ray).add(1).mul(44);
      const seed = lane.floor().mul(.618034).fract();
      const width = smoothstep(.025, .14, lane.fract().sub(.5).abs()).oneMinus();
      const phase = edge.mul(1.6).sub(u.uWind.y.mul(seed.mul(.45).add(.8))).add(seed.mul(13.7)).fract();
      const streak = smoothstep(0, .18, phase).mul(smoothstep(.18, .26, phase).oneMinus());
      hdr.addAssign(vec3(.72, .86, 1).mul(u.uWind.x).mul(width).mul(streak).mul(smoothstep(.48, .9, edge)).mul(seed));
    });
    const mapped = TSL.acesFilmicToneMapping(hdr, TSL.toneMappingExposure);
    const l = mapped.dot(vec3(.2126, .7152, .0722));
    const shade = smoothstep(0, .18, l).oneMinus();
    const light = smoothstep(.45, 1, l);
    const graded = mix(vec3(l), mapped, shade.mul(-.33).add(1.025).sub(light.mul(.09)))
      .add(vec3(.003, .004, .006).add(l.mul(.24)).mul(shade))
      .add(vec3(.036, .013, -.019).mul(light).mul(l.oneMinus()));
    // Vibrance: lift muted colours more than already saturated ones.
    const chroma = graded.r.max(graded.g).max(graded.b).sub(graded.r.min(graded.g).min(graded.b));
    const vivid = mix(vec3(graded.dot(vec3(.2126, .7152, .0722))), graded, chroma.oneMinus().max(0).mul(.16).add(1));
    // Gentle filmic S-curve for depth without crushing shadows.
    const curved = vivid.clamp().toVar();
    const film = mix(curved, curved.mul(curved).mul(curved.mul(-2).add(3)), .1);
    return vec4(TSL.sRGBTransferOETF(film).add(noise.mul(.85 / 255)), 1);
  })();
}

function quad(fragmentNode) {
  const m = new THREE.NodeMaterial();
  m.depthWrite = m.depthTest = m.fog = false;
  m.fragmentNode = fragmentNode;
  return new THREE.QuadMesh(m);
}

export function createGPUComposer(renderer, scene, camera, mirage) {
  const hdr = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType });
  hdr.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  const display = new THREE.RenderTarget(1, 1, { depthBuffer: false });
  const u = {
    uAltitude: uniform(0), uSpace: uniform(0), uVigInt: uniform(.14), uMoving: uniform(false),
    uFocal: uniform(new THREE.Vector2()), uPixel: uniform(new THREE.Vector2()),
    uTurn: uniform(new THREE.Vector3()), uTravel: uniform(new THREE.Vector3()),
    uMotion: uniform(new THREE.Vector4()), uWind: uniform(new THREE.Vector2()),
    uHeat: uniform(mirage.value), uSun: uniform(new THREE.Vector3()), uDepthParams: uniform(new THREE.Vector4())
  };
  const color = texture(hdr.texture);
  const glow = bloom(color.clamp(0, 6), .13, .5, 1.2);
  glow.smoothWidth.value = .28;
  glow.setResolutionScale(.25);
  const clouds = createClouds(camera, hdr.depthTexture);
  const grade = quad(gradedFrame(color, glow.getTextureNode(), texture(hdr.depthTexture), texture(clouds.texture), u));
  // FXAA plus a contrast-limited sharpen. Strong edges are left to FXAA.
  const texel = uniform(new THREE.Vector2());
  const source = texture(display.texture);
  const smoothed = fxaa(texture(display.texture));
  const at = (x, y) => source.sample(uv().add(texel.mul(vec2(x, y)))).level(0).rgb;
  const detail = at(0, 0).mul(4).sub(at(1, 0)).sub(at(-1, 0)).sub(at(0, 1)).sub(at(0, -1));
  const flat = smoothstep(.25, .8, detail.length()).oneMinus();
  const aa = quad(vec4(smoothed.rgb.add(detail.mul(flat).mul(.13).clamp(-.05, .05)).clamp(), 1));
  const sunPoint = new THREE.Vector3();
  function placeSun() {
    const overlay = document.getElementById('sun-lens-flare');
    if (overlay && overlay.style.display !== 'none') overlay.style.display = 'none';
    const dir = airUniforms.uAirSun.value;
    sunPoint.copy(dir).multiplyScalar(1000).add(camera.position).applyMatrix4(camera.matrixWorldInverse);
    const ahead = sunPoint.z < 0;
    sunPoint.applyMatrix4(camera.projectionMatrix);
    const edge = Math.max(Math.abs(sunPoint.x), Math.abs(sunPoint.y));
    const strength = ahead && dir.y > 0 && u.uSpace.value < 1
      ? airUniforms.uAirOutdoor.value * airUniforms.uAirGlow.value.r * THREE.MathUtils.clamp((1 - edge) / .12, 0, 1) : 0;
    u.uSun.value.set(sunPoint.x * .5 + .5, sunPoint.y * .5 + .5, strength);
  }
  function present() {
    placeSun();
    const mapping = renderer.toneMapping, space = renderer.outputColorSpace;
    try {
      if (u.uSpace.value < 1) clouds.render(renderer);
      renderer.setRenderTarget(display);
      grade.render(renderer);
      renderer.setRenderTarget(null);
      // The FXAA input already contains display-encoded pixels.
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
      aa.render(renderer);
    } finally {
      renderer.setRenderTarget(null);
      renderer.toneMapping = mapping;
      renderer.outputColorSpace = space;
    }
  }
  return {
    renderTarget2: hdr, output: { uniforms: u }, _fboOk: true,
    setTier(high) {
      glow.strength.value = high ? .17 : .13;
      glow.radius.value = high ? .62 : .5;
    },
    setSize(w, h) { texel.value.set(1 / w, 1 / h); hdr.setSize(w, h); display.setSize(w, h); clouds.setSize(w, h); },
    warmup() { renderer.setRenderTarget(hdr); renderer.clear(); present(); },
    render() { renderer.setRenderTarget(hdr); renderer.render(scene, camera); present(); },
    dispose() {
      glow.dispose();
      clouds.dispose();
      grade.material.dispose();
      aa.material.dispose();
      display.dispose();
      hdr.dispose();
    }
  };
}
