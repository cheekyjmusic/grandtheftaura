import { Vector3, MathUtils } from 'three';
import { buildPulsePeriodicWave } from './engineSynth.js';

const { clamp, smoothstep } = MathUtils;
const drivingLoops = ['windL', 'windR', 'road', 'brake', 'drift', 'scrape', 'boost'];
const gears = [8, 15, 24, 36, Infinity];
const rpmPerSpeed = [368, 209, 141, 101, 75];
const vehicleY = car => car.y ?? car.mesh?.position.y ?? 0;
const speedOf = car => Math.abs(car.speed ?? car.sp) || 0;

export class VehicleAudio {
  constructor(mix) {
    this.mix = mix;
    this.front = new Vector3();
    this.rear = new Vector3();
    this.left = new Vector3();
    this.right = new Vector3();
    this.traffic = new Map();
    this.waves = new Map();
    this.nextScan = 0;
  }

  drive(v, { speed, brake, drift, nitro, grounded, scrape = 0 }) {
    const mix = this.mix;
    const rate = smoothstep(speed, 0, 52);
    const wind = smoothstep(speed, 11, 49) * (v.isMotorcycle ? 0.58 : 0.44);
    const wheel = v.wheelPivots?.[0]?.position;
    const length = Math.abs(wheel?.z || 1.45);
    const width = Math.abs(wheel?.x || 0.8);
    v.chassis.localToWorld(this.front.set(0, 0.27, length));
    v.chassis.localToWorld(this.rear.set(0, 0.32, -length));
    v.chassis.localToWorld(this.left.set(-width, 1.12, 0.48));
    v.chassis.localToWorld(this.right.set(width, 1.12, 0.48));

    // Uncorrelated wind around the mirrors, road noise below the wheel wells.
    mix.loop('windL', 'wind', this.left, wind, 0.82 + rate * 0.36);
    mix.loop('windR', 'wind', this.right, wind, 0.9 + rate * 0.33);
    const road = grounded ? smoothstep(speed, 0, 14) * (0.16 + rate * 0.14) : 0;
    mix.loop('road', 'road', this.rear, road, 0.65 + rate * 0.66);
    mix.loop('brake', 'brake', this.front, brake * (0.31 - 0.17 * drift), 0.73 + 0.26 * rate + 0.05 * brake);
    mix.loop('drift', 'drift', this.rear, drift * 0.64, 0.79 + 0.16 * rate + 0.13 * drift);
    mix.loop('scrape', 'scrape', v, scrape * 0.72, 0.72 + 0.52 * rate);
    if (!nitro) this.boosted = null;
    else if (this.boosted !== v && mix.buffers.has('nitro')) {
      mix.play('nitro', this.rear, 1.22, 1, true);
      this.boosted = v;
    }
    mix.loop('boost', 'boost', this.rear, nitro ? 0.67 : 0, 0.92 + rate * 0.14);
    this.driver = v;
  }

  park() {
    if (!this.driver) return;
    for (const key of drivingLoops) this.mix.release(key);
    this.driver = this.boosted = null;
  }

  // Each nearby vehicle gets its own bank-firing waveform. Use native nodes
  // for traffic so the full combustion simulation runs only for the driver.
  addTraffic(car) {
    const ctx = this.mix.ctx;
    const heavy = car.isBus || car.isSemiTruck;
    const model = heavy ? 'default' : car.isMotorcycle ? 'motorcycle' : car.isSupercar ? 'supercar' :
      car.model === 'mustang' ? 'mustang' : 'traffic';
    if (!this.waves.has(model)) this.waves.set(model, buildPulsePeriodicWave(ctx, model));
    const motor = ctx.createOscillator(), muffler = ctx.createBiquadFilter();
    motor.setPeriodicWave(this.waves.get(model));
    motor.detune.value = Math.random() * 110 - 55;
    muffler.Q.value = -3;
    const voice = this.mix.emitter(new Vector3(car.x, vehicleY(car), car.z), 4);
    voice.input.gain.value = 0;
    motor.connect(muffler).connect(voice.input);
    motor.start();
    motor.onended = () => {
      motor.disconnect();
      muffler.disconnect();
      this.mix.remove(voice);
    };
    this.traffic.set(car, { motor, muffler, voice, heavy, gear: 0, speed: speedOf(car) });
  }

  dropTraffic(car) {
    const { motor, voice, tires } = this.traffic.get(car);
    const t = this.mix.ctx.currentTime;
    voice.input.gain.setTargetAtTime(0, t, 0.035);
    motor.stop(t + 0.19);
    tires?.stop(t + 0.19);
    this.traffic.delete(car);
  }

  reset() {
    this.park();
    for (const car of this.traffic.keys()) this.dropTraffic(car);
    this.nextScan = 0;
  }

  update(eye, vehicles, police, active, dt) {
    if (this.driver && active !== this.driver) this.park();
    const t = this.mix.ctx.currentTime;
    if (t >= this.nextScan) {
      this.nextScan = t + 0.12;
      const candidates = [];
      let fire = null, fireD2 = 45 ** 2;
      const consider = (v, running) => {
        const d2 = (v.x-eye.x)**2 + (vehicleY(v)-eye.y)**2 + (v.z-eye.z)**2;
        if (v.onFire && d2 < fireD2) { fire = v; fireD2 = d2; }
        if (running && d2 < 68 ** 2 && v !== active && !v.destroyed && !v.water?.active && !v.isTrailer && !v.isBicycle) {
          candidates.push({ v, score: d2 * (this.traffic.has(v) ? 0.76 : 1) });
        }
      };
      for (const v of vehicles) {
        if (!v || v.despawned) continue;
        const running = v.isTraffic || v.occupants?.some(o => o.seat === 0);
        if (running || v.onFire) consider(v, running);
      }
      for (const v of police) consider(v, true);
      this.mix.loop('fire', 'fire', fire, fire ? 0.46 : 0, 1);
      // Prefer already audible engines when two candidates are nearly equidistant.
      const audible = candidates.sort((a,b) => a.score - b.score).slice(0, 6);
      for (const v of this.traffic.keys()) {
        if (!audible.some(c => c.v === v)) this.dropTraffic(v);
      }
      for (const { v } of audible) if (!this.traffic.has(v)) this.addTraffic(v);
    }
    for (const [v, e] of this.traffic) {
      if (v === active || v.despawned || v.destroyed || v.water?.active) {
        this.dropTraffic(v);
        continue;
      }
      const p = e.voice.position.set(v.x, vehicleY(v) + 0.62, v.z);
      const distance = p.distanceTo(eye);
      const speed = speedOf(v);
      const accel = clamp((speed - e.speed) / Math.max(0.01, dt), -6, 5);
      const closing = clamp(((e.distance ?? distance) - distance) / Math.max(0.01, dt), -55, 55);
      e.speed = speed;
      // Hysteresis prevents rapid hunting when cruising at a gear boundary.
      while (speed > gears[e.gear]) e.gear++;
      while (e.gear && speed < gears[e.gear - 1] - 2.5) e.gear--;
      const rpm = (780 + speed * rpmPerSpeed[e.gear] + Math.max(0, accel) * 92 + Math.sin(5*t + v.z) * 14)
        * (e.heavy ? 0.63 : v.isMotorcycle ? 1.48 : 1);
      const load = clamp(0.08 + speed * 0.018 + accel * 0.1, 0, 1);
      const doppler = 343 / (343 - closing);
      const hz = rpm / 120 * doppler;
      // Start at the current engine speed, never glide down from 440 Hz.
      if (e.distance === undefined) e.motor.frequency.setValueAtTime(hz, t);
      else e.motor.frequency.setTargetAtTime(hz, t, 0.09);
      e.distance = distance;
      e.muffler.frequency.setTargetAtTime((e.heavy ? 390 : 510) + load * 1750, t, 0.09);
      // Share the motor's panner and fade for tire noise on passing cars.
      const road = this.mix.buffers.get('road');
      if (speed > 1 && !e.tires && road) {
        e.tires = this.mix.ctx.createBufferSource();
        e.tires.buffer = road;
        e.tires.loop = true;
        e.rolling = this.mix.ctx.createGain();
        e.rolling.gain.value = 0;
        e.tires.connect(e.rolling).connect(e.voice.input);
        e.tires.start(0, Math.random() * road.duration);
      }
      if (e.tires) {
        e.rolling.gain.setTargetAtTime(smoothstep(speed, 1, 19) * 2.6, t, 0.08);
        e.tires.playbackRate.setTargetAtTime((0.78 + smoothstep(speed, 0, 30) * 0.68) * doppler, t, 0.07);
      }
      const gain = (0.065 + 0.133 * load) * (1 - smoothstep(distance, 42, 68));
      e.voice.input.gain.setTargetAtTime(gain, t, 0.065);
    }
  }
}
