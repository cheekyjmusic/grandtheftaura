// Numerical and scheduling checks. tools/check-water.html exercises real GPU draws.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { gerstnerBands, gerstnerHeight, swellBands, swellHeight } from '../js/water/swell.js';

registerHooks({
  resolve(id, ctx, next) {
    return id === 'three'
      ? { shortCircuit:true, url:new URL('../vendor/webgpu/three.webgpu.js', import.meta.url).href }
      : next(id, ctx);
  }
});
const { createWaterSpectrum, BAND0_SIZE } = await import('../js/water/spectrum.js');
const { createWakeSim } = await import('../js/water/wakeSim.js');
const { WATER_VERTEX_SHADER } = await import('../js/water/shaders.js');

for (const b of swellBands) {
  assert(Math.abs(b.omega ** 2 - 9.81*b.k*Math.tanh(b.k*6.6)) < 1e-12);
  assert(WATER_VERTEX_SHADER.includes(b.omega.toFixed(7)));
}
function rms(scale, depth, distance = 0) {
  let mean = 0, power = 0, skew = 0;
  const count = 24000;
  for (let i = 0; i < count; i++) {
    const h = swellHeight(125, -233, i / 20, depth, scale, distance);
    mean += h;
    power += h*h;
    skew += h*h*h;
  }
  assert(Math.abs(mean / count) < .002, 'swell changed mean sea level');
  if (depth === 6.6 && !distance) assert(skew > 0, 'crests should be sharper than troughs');
  return Math.sqrt(power / count);
}
const calm = rms(.5, 6.6);
assert(calm > .25 && calm < .35);
assert(rms(.75, 6.6) > 1.4*calm);
assert(rms(.5, 3) > calm, 'shoaling');
assert(rms(.5, .6) < calm && rms(.5, -.6) === 0);
assert(rms(.5, 6.6, 120) > 0 && rms(.5, 6.6, 180) === 0);

// Forward-displace a patch like the fallback vertex shader, then query its
// physical location. The inversion should recover height within 4 mm.
for (let n = 0; n < 400; n++) {
  const x = n * 7.015, z = -n * 4.431, t = n / 12;
  const scale = n % 2 ? .5 : .75;
  let px = x, pz = z, height = 0;
  for (const [i, b] of gerstnerBands.entries()) {
    const weight = scale * (i < 2 ? 1.58 : 1);
    const phase = (x*b.dx + z*b.dz)*b.k - t*b.spd;
    const orbit = b.q * Math.min(weight, 1.15) * Math.cos(phase) / b.k;
    px += b.dx * orbit;
    pz += b.dz * orbit;
    height += b.amp * weight * Math.sin(phase);
  }
  assert(Math.abs(height - gerstnerHeight(px, pz, t, scale, 1.58)) < .004);
}

const kicks = [];
const renderer = {
  getRenderTarget() {}, setRenderTarget() {}, getScissorTest() {}, setScissorTest() {},
  getClearColor() {}, setClearColor() {}, getClearAlpha() {}, clear() {},
  render(scene) {
    const impulses = scene.children[0].material.uniforms.uImpVelP;
    if (impulses) kicks.push(impulses.value[0].w);
  }
};
for (const size of [64, 128]) {
  const spectrum = createWaterSpectrum(renderer, {size});
  assert(spectrum.isFFT);
  for (const opts of [{invertOrbit:false}, {invertOrbit:false, footprint:1.8, maxModes:240, windBlend:.4}]) {
    const probe = (x, z) => spectrum.sampleBuoyancy(x, z, 12.3, {}, opts);
    const x = 3307.28, z = -2431.34, h = .0001;
    const base = probe(x, z);
    const tile = probe(x + BAND0_SIZE, z - BAND0_SIZE);
    assert(Math.abs(tile.height - base.height) < 1e-9);
    assert(Math.abs((probe(x+h,z).height - probe(x-h,z).height)/(2*h) - base.gx) < 1e-6);
    assert(Math.abs((probe(x,z+h).height - probe(x,z-h).height)/(2*h) - base.gz) < 1e-6);
  }
  assert(spectrum.update(renderer, 0));
  assert(!spectrum.update(renderer, 1/60, {distant:true}));
  assert(spectrum.update(renderer, 2/60, {distant:true}));
  assert(spectrum.update(renderer, 3/60));
  spectrum.dispose();
}

const wake = createWakeSim(renderer);
assert(!wake.update(renderer, .05, 0, 0));
assert.equal(wake.bounds.w, 0);
wake.addBurst(0, 0, 1, 1, .75);
assert(wake.update(renderer, .05, 0, 0));
assert.deepEqual(kicks, [.75, 0, 0], 'one shot burst repeated across fixed steps');
assert(wake.update(renderer, 1/60, 1, 0), 'tail lost');
assert(!wake.update(renderer, 1/60, 100, 0), 'stale wake after camera cut');
const actors = [{x:100,z:0,waveKick:1}];
assert(!wake.update(renderer, 1/60, 100, 0, {actors, actorCount:0}));
assert(wake.update(renderer, 1/60, 100, 0, {actors}));
assert.equal(kicks.at(-1), 1);
assert(wake.update(renderer, 1/60, 100, 0), 'emitter tail');
for (let i = 0; i < 290; i++) wake.update(renderer, .1, 100, 0);
assert.equal(wake.bounds.w, 0);
assert(!wake.update(renderer, 1/60, 100, 0, {actors:[{x:100,z:0}]}));
assert(!wake.update(renderer, 1/60, 100, 0, {actors:[{x:-10,z:0,waveKick:1}]}));
wake.addBurst(100, 0);
assert(!wake.update(renderer, 1/120, 100, 0));
assert(wake.update(renderer, 1/120, 100, 0), 'reactivation after sleeping');
assert.equal(wake.bounds.w, 1);
assert.equal(kicks.at(-1), 1.4);
wake.dispose();
console.log('Swell, shoreline, Gerstner inversion, FFT probes and wake scheduling passed');
