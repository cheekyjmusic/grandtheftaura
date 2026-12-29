// Physical 4-stroke engine models (one full combustion cycle = 720 crank degrees).
// Bank firing angles create the real exhaust cadence:
// - Cross-plane V8 (Ford 1-5-4-8-6-3-7-2): uneven 90-180-270-180 per bank -> classic muscle lope.
// - 60-degree V12: even 120 deg per bank, 60 deg combined -> velvety idle & screaming top end.
// - Inline-4: even 180 deg cadence -> warm, muted street sedan rumble.
// - Heavy turbo-diesel V8 (tank/default): lower governed RPM, diesel knock & turbo spool whistle.
// Cylinders are [ignition angle, bank, relative pressure, runner delay in ms].
// Small differences in header length become audible as the revs climb.
export const ENGINE_SPECS = {
  mustang: {
    cyls: [
      [0,   0, 1.14, .52], [90,  1, 0.88, .46], [180, 0, 0.94, .09], [270, 1, 1.10, .06],
      [360, 1, 0.87, .34], [450, 0, 1.07, .24], [540, 1, 0.92, .16], [630, 0, 1.05, .39]
    ],
    pulseNorm: 0.98,
    pwIdle: 12.5,
    pwRedline: 30.0,
    attDeg: 3.5,
    scav: 0.30,
    bankAsym: 0.16,
    subMix: 0.16,
    halfMix: 0.10,
    fireMul: 8.0,
    bankMul: 4.0,
    chuffMix: 1.45,
    chuffFc: 720,
    chuffQ: 0.72,
    delayLMs: 6.7,
    delayRMs: 5.8,
    fb: 0.44,
    cross: 0.28,
    damp48k: 0.34,
    driveIdle: 3.0,
    driveWot: 5.4,
    asym: 0.28,
    lope: 0.042,
    tickMix: 0.20,
    intakeMix: 0.65,
    dieselKnock: 0.0,
    turbo: 0.0,
    lpBase: 1150,
    lpRpm: 3000,
    lpThr: 1500,
    rpmScale: 1.0,
    overrunProb: 0.65,
    limiterHz: 14.5,
    outGain: 0.88,
    eq: {
      shelfFc: 115, shelfDb: 3.0,
      bodyFc: 102,  bodyDb: 2.5, bodyQ: 1.1,
      barkFc: 640,  barkDb: 2.2, barkQ: 1.1,
      raspFc: 1750, raspDb: 1.8, raspQ: 1.4
    }
  },
  supercar: {
    cyls: [
      [0,   0, 1.00, .10], [60,  1, 1.05, .16], [120, 0, 0.95, .09], [180, 1, 1.02, .03],
      [240, 0, 1.05, .15], [300, 1, 0.95, .13], [360, 0, 0.99, .17], [420, 1, 1.06, .10],
      [480, 0, 0.94, .06], [540, 1, 1.01, .08], [600, 0, 1.06, .12], [660, 1, 0.96, .04]
    ],
    pulseNorm: 0.78,
    pwIdle: 11.5,
    pwRedline: 25.0,
    attDeg: 3.2,
    scav: 0.26,
    bankAsym: 0.10,
    subMix: 0.18,
    halfMix: 0.14,
    fireMul: 12.0,
    bankMul: 6.0,
    chuffMix: 1.20,
    chuffFc: 1050,
    chuffQ: 0.80,
    delayLMs: 2.55,
    delayRMs: 2.90,
    fb: 0.56,
    cross: 0.44,
    damp48k: 0.22,
    driveIdle: 2.6,
    driveWot: 5.2,
    asym: 0.18,
    lope: 0.015,
    tickMix: 0.14,
    intakeMix: 0.85,
    dieselKnock: 0.0,
    turbo: 0.0,
    lpBase: 1500,
    lpRpm: 4400,
    lpThr: 1900,
    rpmScale: 1.0,
    overrunProb: 0.85,
    limiterHz: 17.5,
    outGain: 0.80,
    eq: {
      shelfFc: 130, shelfDb: 4.0,
      bodyFc: 125,  bodyDb: 2.5, bodyQ: 1.1,
      barkFc: 1180, barkDb: 2.5, barkQ: 1.4,
      raspFc: 2550, raspDb: 2.0, raspQ: 1.7
    }
  },
  traffic: {
    cyls: [
      [0,   0, 1.05, .24], [180, 1, 0.96, .10], [360, 0, 1.01, .27], [540, 1, 0.98, .11]
    ],
    pulseNorm: 1.15,
    pwIdle: 24.0,
    pwRedline: 46.0,
    attDeg: 7.5,
    scav: 0.20,
    bankAsym: 0.06,
    subMix: 0.16,
    halfMix: 0.08,
    fireMul: 4.0,
    bankMul: 2.0,
    chuffMix: 0.95,
    chuffFc: 460,
    chuffQ: 0.78,
    delayLMs: 9.2,
    delayRMs: 8.7,
    fb: 0.26,
    cross: 0.62,
    damp48k: 0.48,
    driveIdle: 2.0,
    driveWot: 3.2,
    asym: 0.14,
    lope: 0.020,
    tickMix: 0.12,
    intakeMix: 0.36,
    dieselKnock: 0.0,
    turbo: 0.0,
    lpBase: 680,
    lpRpm: 1500,
    lpThr: 700,
    rpmScale: 1.0,
    overrunProb: 0.0,
    limiterHz: 12.0,
    outGain: 0.72,
    eq: {
      shelfFc: 110, shelfDb: 5.0,
      bodyFc: 98,   bodyDb: 2.5, bodyQ: 1.1,
      barkFc: 420,  barkDb: 3.2, barkQ: 1.0,
      raspFc: 1150, raspDb: 0.0, raspQ: 1.2
    }
  },
  default: {
    cyls: [
      [0,   0, 1.11, .72], [90,  1, 0.91, .68], [180, 0, 1.02, .12], [270, 1, 0.94, .08],
      [360, 1, 1.08, .44], [450, 0, 0.93, .23], [540, 1, 1.03, .27], [630, 0, 0.97, .58]
    ],
    pulseNorm: 0.98,
    pwIdle: 15.0,
    pwRedline: 30.0,
    attDeg: 3.2,
    scav: 0.24,
    bankAsym: 0.14,
    subMix: 0.14,
    halfMix: 0.12,
    fireMul: 8.0,
    bankMul: 4.0,
    chuffMix: 1.25,
    chuffFc: 520,
    chuffQ: 0.78,
    delayLMs: 11.4,
    delayRMs: 10.6,
    fb: 0.34,
    cross: 0.42,
    damp48k: 0.42,
    driveIdle: 3.0,
    driveWot: 4.8,
    asym: 0.28,
    lope: 0.048,
    tickMix: 0.18,
    intakeMix: 0.50,
    dieselKnock: 0.85,
    turbo: 0.28,
    lpBase: 850,
    lpRpm: 2100,
    lpThr: 1050,
    rpmScale: 0.58,
    overrunProb: 0.0,
    limiterHz: 10.5,
    outGain: 0.81,
    eq: {
      shelfFc: 98,  shelfDb: 3.0,
      bodyFc: 78,   bodyDb: 2.5, bodyQ: 1.2,
      barkFc: 480,  barkDb: 3.8, barkQ: 1.1,
      raspFc: 1420, raspDb: 4.2, raspQ: 1.9
    }
  }
};

// The bike shares the four-cylinder firing pattern but has a short free-flowing
// exhaust and a considerably higher redline than the sedan.
ENGINE_SPECS.motorcycle = {
  ...ENGINE_SPECS.traffic,
  rpmScale: 1.48, pwIdle: 17, pwRedline: 34, attDeg: 4,
  delayLMs: 3.4, delayRMs: 3.7, fb: .45,
  chuffFc: 950, intakeMix: .81, driveWot: 4.6,
  lpBase: 1250, lpRpm: 4600, lpThr: 1200,
  overrunProb: .38, limiterHz: 18,
  eq: { ...ENGINE_SPECS.traffic.eq, shelfDb: 1, barkFc: 1450, raspFc: 2800, raspDb: 2 }
};

// One normalized blowdown pulse. The positive pressure front is followed by
// a lower-pressure scavenging wave. Both ends have zero slope. The same table
// drives the worklet and the cheaper periodic waves used by passing traffic.
function pressureTable(scav) {
  const table = new Float32Array(1282);
  for (let i = 0; i <= 1280; i++) {
    const x = i / 256 - 1;
    if (x < 0) table[i] = .5 + .5 * Math.cos(Math.PI * x);
    else {
      const tail = x > 3 ? .5 + .5 * Math.cos((x - 3) * Math.PI) : 1;
      table[i] = Math.exp(-x) * tail - scav * Math.sin(x * Math.PI / 4) ** 2;
    }
  }
  return table;
}

function pulseAt(table, angle, attack, decay) {
  if (angle <= 0) return 0;
  const t = angle < attack ? angle * 256 / attack : 256 + (angle - attack) * 256 / decay;
  if (t >= 1280) return 0;
  const i = t | 0;
  return table[i] + (table[i+1] - table[i]) * (t - i);
}

// Fourier coefficients of one 720° cycle with the runner delays evaluated
// near cruising RPM. OscillatorNode handles band limiting as pitch changes.
export function buildPulsePeriodicWave(ctx, model) {
  const spec = ENGINE_SPECS[model] || ENGINE_SPECS.default;
  const table = pressureTable(spec.scav);
  const wave = new Float32Array(512);
  const width = spec.pwIdle * .6 + spec.pwRedline * .4;
  for (let i = 0; i < wave.length; i++) {
    for (const [angle, bank, pressure, delay] of spec.cyls) {
      const age = (720 + 720 * i / wave.length - angle - 18 * delay * spec.rpmScale) % 720;
      const level = pressure * (bank ? 1 - spec.bankAsym : 1 + spec.bankAsym);
      wave[i] += level * pulseAt(table, age, spec.attDeg, width);
    }
  }
  const real = new Float32Array(61);
  const imag = new Float32Array(61);
  let energy = 0;
  for (let k = 1; k < real.length; k++) {
    let re = 0, im = 0;
    const step = 2 * Math.PI * k / wave.length;
    for (let i = 0; i < wave.length; i++) {
      re += wave[i] * Math.cos(step * i);
      im += wave[i] * Math.sin(step * i);
    }
    real[k] = 2 * re / wave.length;
    imag[k] = 2 * im / wave.length;
    energy += real[k] ** 2 + imag[k] ** 2;
  }
  // Leave headroom for the firing order harmonic and saturation stage.
  const norm = Math.sqrt(.5 * energy) * 2.4;
  for (let k = 1; k < real.length; k++) {
    real[k] /= norm;
    imag[k] /= norm;
  }
  return ctx.createPeriodicWave(real, imag, { disableNormalization: true });
}

export function buildSaturationCurve(drive = 3.2, asym = .22) {
  const curve = new Float32Array(1025);
  const bias = Math.tanh(asym);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    curve[i] = (Math.tanh(drive * x + asym) - bias) / (1 + bias);
  }
  return curve;
}

// Installed in the audio thread. Keep the rendering path allocation-free.
function installEngine(specs, pressureTable, pulseAt) {
  const sr = sampleRate;
  const tau = Math.PI * 2;
  const smooth = seconds => 1 - Math.exp(-1 / (seconds * sr));
  const rpmRate = smooth(.023);
  const loadRate = smooth(.019);
  const releaseRate = smooth(.027);
  const attackRate = smooth(.016);
  const driftRate = smooth(.012);
  const turboRate = smooth(.24);
  const heatRate = smooth(.65);
  const hpPole = Math.exp(-tau * 24 / sr);
  const popDecay = Math.exp(-1 / (.024 * sr));
  const boomDecay = Math.exp(-1 / (.074 * sr));
  const attackStep = 1 / (.003 * sr);
  const popFilter = 1 - .77 ** (48000 / sr);
  const noiseLevel = Math.sqrt(sr / 48000);

  // Keep isolated peaks from coincident combustion and overrun transients
  // below full scale without compressing the normal firing envelope.
  function softPeak(x) {
    const a = Math.abs(x);
    return a <= .72 ? x : Math.sign(x) * (.72 + .26 * Math.tanh((a - .72) / .26));
  }

  class BandPass {
    constructor(hz, q) {
      const w = tau * Math.min(hz / sr, .42);
      const a = Math.sin(w) / (2 * q);
      this.b = a / (1 + a);
      this.a1 = 2 * Math.cos(w) / (1 + a);
      this.a2 = (a - 1) / (a + 1);
      this.clear();
    }
    clear() { this.z1 = this.z2 = 0; }
    step(x) {
      const b = this.b * x;
      const y = b + this.z1;
      this.z1 = this.a1 * y + this.z2;
      this.z2 = this.a2 * y - b;
      return y;
    }
  }

  // The round-trip delay through the exhaust changes as the gases heat up.
  // Fractional taps avoid pitch stepping when that delay changes.
  class Pipe {
    constructor() {
      this.data = new Float32Array(Math.ceil(sr * .015));
      this.clear();
    }
    clear() {
      this.data.fill(0);
      this.index = this.returned = this.mean = this.lp1 = this.lp2 = 0;
    }
    reflect(delay, damping) {
      const buf = this.data;
      let tap = this.index - delay;
      if (tap < 0) tap += buf.length;
      const j = tap | 0;
      const echo = buf[j] + (buf[j + 1 === buf.length ? 0 : j + 1] - buf[j]) * (tap - j);
      this.returned += (echo - this.returned) * damping;
      return this.returned;
    }
    step(x, echo, drive, bias, pole) {
      this.data[this.index] = x + echo;
      if (++this.index === this.data.length) this.index = 0;
      // Remove the pulse train's varying pressure offset before saturation so
      // increasing engine load cannot push the tube into continuous clipping.
      const mix = x * .69 + this.returned * .44;
      this.mean += (mix - this.mean) * (1 - hpPole);
      const sat = Math.tanh((mix - this.mean) * drive + bias);
      this.lp1 += (sat - this.lp1) * pole;
      this.lp2 += (this.lp1 - this.lp2) * pole;
      return this.lp2;
    }
  }

  class Engine extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [
        { name: 'rpm', defaultValue: 800, minValue: 0, maxValue: 12000, automationRate: 'k-rate' },
        { name: 'throttle', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
        { name: 'speedRatio', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
        { name: 'limiter', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
        { name: 'active', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' }
      ];
    }
    constructor() {
      super();
      this.seed = 0x13579bdf;
      this.left = new Pipe();
      this.right = new Pipe();
      this.intake = new BandPass(1460, 1.35);
      this.block = new BandPass(132, 1.02);
      this.knock = new BandPass(1420, 3.6);
      // At most three overlapping blowdowns even on the V12 at redline.
      this.shots = Array.from({ length: 3 }, () => ({ level: 0, age: 0, attack: 1, width: 1, bank: 0 }));
      this.pendingModel = null;
      this.env = 0;
      this.load = 0;
      this.rpm = 800;
      this.setModel('mustang');
      this.port.onmessage = ({data}) => {
        if (data?.type === 'model') {
          const model = Object.prototype.hasOwnProperty.call(specs, data.model) ? data.model : 'default';
          this.pendingModel = model === this.model ? null : model;
          if (!this.env && this.pendingModel) this.setModel(model);
        } else if (data?.type === 'reset') {
          this.env = 0;
          this.clear();
        } else if (data?.type === 'backfire') {
          const strength = Number.isFinite(data.intensity) ? Math.min(1.5, Math.max(.2, data.intensity)) : 1;
          this.pop(.71 * strength);
          this.nextPop = .045 + .047 * Math.abs(this.random());
          this.afterPop = strength * (.28 + .23 * Math.abs(this.random()));
        }
      };
    }

    random() {
      let x = this.seed;
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      this.seed = x;
      return x / 2147483648;
    }

    clear() {
      this.left.clear();
      this.right.clear();
      this.exhaust.clear();
      this.intake.clear();
      this.block.clear();
      this.knock.clear();
      for (const shot of this.shots) shot.level = 0;
      this.index = this.cylinder = this.degrees = 0;
      this.drift = this.driftTarget = this.heat = 0;
      this.turbo = this.spool = this.limiter = 0;
      this.crackle = this.nextPop = this.afterPop = 0;
      this.popNoise = this.popEnv = this.boomEnv = this.boomPhase = 0;
      this.popAttack = this.exhaustDC = this.pressureDC = 0;
    }

    setModel(model) {
      this.pendingModel = null;
      this.model = model;
      const p = this.spec = specs[model];
      this.table = pressureTable(p.scav);
      this.exhaust = new BandPass(p.chuffFc, p.chuffQ);
      this.delayL = p.delayLMs * .001 * sr;
      this.delayR = p.delayRMs * .001 * sr;
      this.damping = 1 - p.damp48k ** (48000 / sr);
      this.clear();
    }

    pop(strength) {
      this.popEnv = Math.max(this.popEnv, strength);
      this.boomEnv = Math.max(this.boomEnv, strength);
      this.boomPhase = this.popAttack = 0;
    }

    // At each ignition, latch the pressure, width, and propagation time for
    // that cylinder. Cutting spark suppresses whole firings on the limiter.
    fire(step, revs) {
      const p = this.spec;
      const cyl = p.cyls[this.cylinder];
      const shot = this.shots[this.index];
      this.index = (this.index + 1) % this.shots.length;
      const idle = Math.max(0, 1 - revs * 2.3);
      this.driftTarget = this.driftTarget * .56 + this.random() * (.004 + p.lope * idle + .009 * this.load);
      const variation = 1 + this.random() * (.12 + idle * .16 + .09 * this.load);
      const delay = .11 + cyl[3] + this.random() * .095;
      shot.level = cyl[2] * variation * p.pulseNorm * (this.limiter > .58 ? .055 : 1);
      shot.bank = cyl[1];
      shot.age = this.degrees - cyl[0] - step * sr * .001 * delay;
      shot.attack = Math.max(p.attDeg * (1 - .25 * this.load), step * 5);
      shot.width = (p.pwIdle + (p.pwRedline - p.pwIdle) * revs) * (1 - .27 * this.load);
      if (++this.cylinder === p.cyls.length) {
        this.cylinder = 0;
        this.degrees -= 720;
      }
    }

    process(inputs, outputs, params) {
      const output = outputs[0];
      if (!output?.length) return true;
      const bay = output[0], tail = output[1];
      const active = params.active[0] > .5 && !this.pendingModel;
      if (!active && this.env < .0001) {
        bay.fill(0);
        tail?.fill(0);
        if (this.pendingModel) this.setModel(this.pendingModel);
        else if (this.env) this.clear();
        this.env = 0;
        return true;
      }

      const p = this.spec;
      const rpm = Math.max(500, params.rpm[0]);
      const load = params.throttle[0];
      const limiting = params.limiter[0] > .5;
      if (!this.env) {
        this.rpm = rpm;
        this.load = load;
      }
      const revs = Math.min(1, this.rpm / 8000);
      const throttle = this.load;
      const drive = (p.driveIdle + (p.driveWot - p.driveIdle) * throttle) * .61;
      const bias = p.asym * .58;
      const cutoff = p.lpBase + revs * p.lpRpm + throttle * p.lpThr;
      const pole = 1 - Math.exp(-tau * cutoff / sr);
      const envRate = active ? attackRate : this.pendingModel ? smooth(.004) : releaseRate;
      const baseLevel = .61 - .25 * Math.min(1, revs * 3.3);
      const ramAir = 1 + .12 * params.speedRatio[0];
      const induction = p.intakeMix * (.13 + .92 * throttle * ramAir) * (.29 + .71 * revs);
      const blockGain = p.fireMul === 8 ? 1 : .65;
      const turboTarget = p.turbo ? revs ** 1.25 * (.22 + .78 * throttle) : 0;
      const heatTarget = revs * .45 + throttle * .55;
      const cutRate = p.limiterHz / sr;
      const cross = p.cross * p.fb * .45;

      for (let i = 0; i < bay.length; i++) {
        this.env += ((active ? 1 : 0) - this.env) * envRate;
        this.rpm += (rpm - this.rpm) * rpmRate;
        this.drift += (this.driftTarget - this.drift) * driftRate;
        this.heat += (heatTarget - this.heat) * heatRate;
        const oldLoad = this.load;
        this.load += (load - this.load) * loadRate;

        // Off-throttle burbles on high-RPM deceleration. Reapplying power
        // suppresses them, leaving just the short pop during a fast shift.
        if (oldLoad >= .32 && this.load < .32 && this.rpm > 2700 && p.overrunProb) {
          this.crackle = .38 + .55 * Math.abs(this.random());
          this.nextPop = Math.max(this.nextPop, .085);
        }
        if (this.load > .42 || this.rpm < 1900) this.crackle = 0;
        if (this.crackle > 0) this.crackle -= 1 / sr;
        if (this.nextPop > 0) this.nextPop -= 1 / sr;
        else if (this.afterPop) {
          this.pop(this.afterPop);
          this.afterPop = 0;
          this.nextPop = .075;
        } else if (this.crackle > 0) {
          if (Math.abs(this.random()) < p.overrunProb) this.pop(.27 + this.crackle * .49);
          this.nextPop = .09 + .19 * Math.abs(this.random());
        }

        if (limiting) {
          this.limiter += cutRate;
          if (this.limiter >= 1) {
            this.limiter -= 1;
            this.pop(.34 + .25 * this.random());
          }
        } else this.limiter = 0;

        const step = (this.rpm * 6 * p.rpmScale / sr) * (1 + this.drift);
        if (this.degrees >= p.cyls[this.cylinder][0]) this.fire(step, revs);
        this.degrees += step;
        let bankL = 0, bankR = 0, tick = 0;
        for (let j = 0; j < this.shots.length; j++) {
          const shot = this.shots[j];
          if (!shot.level) continue;
          const pulse = shot.level * pulseAt(this.table, shot.age, shot.attack, shot.width);
          if (shot.bank) bankR += pulse;
          else bankL += pulse;
          if (shot.age < shot.attack * 2 && pulse > 0) tick += pulse;
          shot.age += step;
          if (shot.age > shot.attack + 4 * shot.width) shot.level = 0;
        }

        // Pressure-driven exhaust turbulence and separate intake/valvetrain
        // noise. The airbox resonates in response to the induction pulses.
        const gas = this.random();
        const air = this.random();
        const pressure = bankL + bankR;
        const flow = this.exhaust.step(gas * noiseLevel) * p.chuffMix * (.55 + this.load * (.41 + .46 * revs));
        const airbox = this.intake.step(air * noiseLevel * .66 + pressure * 1.35) * induction;
        const valve = air * tick * p.tickMix;
        const knock = p.dieselKnock ? this.knock.step(tick * (.8 + gas * .4)) * p.dieselKnock * 2.2 : 0;
        const phase = this.degrees * Math.PI / 360;
        const body = (Math.sin(phase * p.fireMul) * p.subMix + Math.sin(phase * p.bankMul + .4) * p.halfMix)
          * (.83 - revs * .58);
        let boost = 0;
        if (p.turbo) {
          this.turbo += (turboTarget - this.turbo) * turboRate;
          this.spool += tau * (1280 + this.turbo * 2900) / sr;
          if (this.spool >= tau) this.spool -= tau;
          boost = Math.sin(this.spool) * p.turbo * this.turbo * .22;
        }

        let pop = 0, crack = 0;
        if (this.boomEnv > .0001) {
          this.popAttack = Math.min(1, this.popAttack + attackStep);
          this.popNoise += (air * noiseLevel - this.popNoise) * popFilter;
          this.boomPhase += tau * (47 + 92 * this.boomEnv) / sr;
          crack = this.popNoise * this.popEnv * this.popAttack;
          pop = crack * 2.05 + Math.sin(this.boomPhase) * this.boomEnv * .49 * this.popAttack;
          this.popEnv *= popDecay;
          this.boomEnv *= boomDecay;
        }
        // Alternating thrust into the block excites a lower body resonance.
        // Preserve the uneven V8 bank cadence even after a mono downmix.
        const resonance = this.block.step(bankL - bankR + flow * .42) * (.40 + this.load * .48) * blockGain;
        const shared = body + flow * .19 + pop;
        const l = shared + bankL * (1 + p.bankAsym + flow);
        const r = shared + bankR * (1 - p.bankAsym + flow);
        const length = 1 - .095 * this.heat;
        const echoL = this.left.reflect(this.delayL * length, this.damping);
        const echoR = this.right.reflect(this.delayR * length, this.damping);
        const wetL = this.left.step(l, echoL * p.fb + echoR * cross, drive, bias, pole);
        const wetR = this.right.step(r, echoR * p.fb + echoL * cross, drive, bias, pole);

        // Output two microphone feeds. The mixer places channel 0 under the
        // hood and channel 1 at the tailpipe, each with its own spatial cues.
        const mean = .5 * (wetL + wetR);
        this.exhaustDC += (mean - this.exhaustDC) * (1 - hpPole);
        this.pressureDC += (pressure - this.pressureDC) * (1 - hpPole);
        const exhaust = mean - this.exhaustDC;
        const mechanical = airbox + boost + knock + valve * .38;
        const motor = .33 * exhaust + .35 * (pressure - this.pressureDC) + .8 * body
          + 1.68 * mechanical + 1.35 * resonance + .16 * crack;
        const pipe = 1.21 * exhaust + .35 * mechanical + .63 * resonance + 1.69 * crack;
        const gain = p.outGain * (baseLevel + .20 * this.load + .062 * revs) * this.env;
        bay[i] = softPeak((tail ? motor : (motor + pipe) * .5) * gain);
        if (tail) tail[i] = softPeak(pipe * gain);
      }
      return true;
    }
  }

  registerProcessor('realistic-engine-processor', Engine);
}

export const ENGINE_WORKLET_CODE =
  `(${installEngine})(${JSON.stringify(ENGINE_SPECS)}, ${pressureTable}, ${pulseAt});`;
