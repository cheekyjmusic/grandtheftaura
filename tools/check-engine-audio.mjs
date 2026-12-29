import assert from 'node:assert/strict';
import {
  ENGINE_SPECS, ENGINE_WORKLET_CODE, buildPulsePeriodicWave, buildSaturationCurve
} from '../js/engineSynth.js';

// Evaluate exactly the source sent to audioWorklet.addModule, with a stub for
// the host's registration hook and MessagePort. No audio device is required.
function makeEngine(rate) {
  let Engine;
  class Processor { port = {}; }
  const install = new Function('sampleRate', 'AudioWorkletProcessor', 'registerProcessor', ENGINE_WORKLET_CODE);
  install(rate, Processor, (name, type) => {
    assert.equal(name, 'realistic-engine-processor');
    Engine = type;
  });
  return new Engine();
}

function rms(buffer) {
  return Math.sqrt(buffer.reduce((sum, x) => sum + x * x, 0) / buffer.length);
}

// Check a small band around the expected firing frequency. Cycle-to-cycle
// variation spreads some of the energy into neighboring frequencies.
function amplitude(buffer, hz, rate) {
  let a = 0, b = 0;
  const step = 2 * Math.PI * hz / rate;
  for (let i = 0; i < buffer.length; i++) {
    a += buffer[i] * Math.cos(i * step);
    b += buffer[i] * Math.sin(i * step);
  }
  return 2 * Math.hypot(a, b) / buffer.length;
}

const shape = buildSaturationCurve();
assert.equal(shape[(shape.length - 1) / 2], 0);
assert.ok(shape.every(x => Math.abs(x) <= 1));
for (const [model, spec] of Object.entries(ENGINE_SPECS)) {
  const wave = buildPulsePeriodicWave({ createPeriodicWave: (re, im) => ({ re, im }) }, model);
  assert.equal(wave.re[0], 0);
  assert.equal(wave.im[0], 0);
  const order = spec.cyls.length;
  assert.ok(Math.hypot(wave.re[order], wave.im[order]) > .05, model);
}

for (const rate of [44100, 48000, 96000]) {
  const engine = makeEngine(rate);
  const params = { rpm: [900], active: [0], throttle: [0], limiter: [0], speedRatio: [0] };
  const channels = rate === 44100 ? 1 : 2;
  const output = Array.from({ length: channels }, () => new Float32Array(128));
  function render(seconds) {
    const mono = new Float32Array(Math.ceil(rate * seconds / 128) * 128);
    for (let i = 0; i < mono.length; i += 128) {
      assert.equal(engine.process([], [output], params), true);
      for (const buffer of output) {
        for (let j = 0; j < 128; j++) {
          assert.ok(Math.abs(buffer[j]) < 1, 'non-finite or clipped output');
          mono[i + j] += buffer[j] / channels;
        }
      }
    }
    return mono;
  }
  assert.equal(rms(render(.01)), 0);
  params.active[0] = 1;
  for (const [model, spec] of Object.entries(ENGINE_SPECS)) {
    engine.port.onmessage({ data: { type: 'model', model } });
    params.rpm[0] = 900;
    params.throttle[0] = params.speedRatio[0] = 0;
    render(.15);
    const idle = rms(render(.25));
    assert.ok(idle > .01, model + ' idle');
    params.rpm[0] = 3600;
    params.throttle[0] = params.speedRatio[0] = 1;
    render(.2);
    const loaded = render(.25);
    assert.ok(rms(loaded) > idle * 1.15, model + ' load response');
    if (channels === 2) {
      const [bay, tail] = output;
      assert.ok(rms(bay) > .01 && rms(tail) > .01, model + ' audible at both emitters');
      assert.ok(rms(bay.map((x, i) => x - tail[i])) > .01, model + ' distinct engine and exhaust feeds');
    }
    const firingHz = 3600 / 120 * spec.rpmScale * spec.cyls.length;
    const peak = Math.max(...[-4, 0, 4].map(offset => amplitude(loaded, firingHz + offset, rate)));
    assert.ok(peak > .012, model + ' firing frequency');
    params.rpm[0] = 7850;
    params.limiter[0] = 1;
    render(.2);
    params.limiter[0] = params.throttle[0] = 0;
    engine.port.onmessage({ data: { type: 'backfire', intensity: 1 } });
    render(.25);
  }
  params.active[0] = 0;
  render(.32);
  assert.equal(rms(render(.04)), 0, 'engine still audible after leaving vehicle');
}
console.log('Engine synthesis: all models, fallback waves, mono/stereo, 44.1/48/96 kHz passed');
