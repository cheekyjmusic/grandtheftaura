import { Matrix4, Vector3 } from 'three';

// Mono sources go through the same camera-relative HRTF and air absorption.
// The two slightly different reflection paths stay stereo after spatialization.
const distances = {
  blast: 18, crash: 7, dent: 5, horn: 7, jetshoot: 10, shot: 7,
  doorRoll: 6, doorStop: 6, water: 8, swim: 4, splash: 4, festival: 9,
  wind: 4, road: 4, brake: 4, drift: 5, scrape: 4, nitro: 6, boost: 5
};
const bank = [
  'nitro', 'boost', 'wind', 'road', 'brake', 'drift', 'scrape', 'crash', 'dent', 'gear',
  'horn', 'blast', 'doorRoll', 'doorStop', 'door', 'water', 'swim', 'splash',
  'click', 'step1', 'step2', 'stepSoft', 'stepMetal', 'pickup', 'charge', 'pulse',
  'shot', 'alarm', 'thud', 'metal', 'hit', 'smash', 'squeak', 'growl', 'bird',
  'splat', 'ding', 'sleep', 'heal', 'miss', 'dive', 'festival', 'fire',
  'punch1', 'punch2', 'punch3', 'swingSlow', 'swingFast', 'hurt', 'glassbreak', 'jetshoot'
];

function lowpass(ctx, hz) {
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = hz;
  filter.Q.value = -3;
  return filter;
}

export class SpatialAudio {
  constructor(ctx) {
    this.ctx = ctx;
    this.view = new Matrix4();
    this.local = new Vector3();
    this.buffers = new Map();
    this.loading = new Map();
    this.sources = new Set();
    this.loops = new Map();
    this.shots = new Set();
    this.bus = ctx.createGain();
    this.environment = lowpass(ctx, 20000);
    this.master = ctx.createGain();
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 6;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.16;
    this.bus.connect(this.environment).connect(limiter).connect(this.master).connect(ctx.destination);
    const reflected = lowpass(ctx, 3400);
    const split = ctx.createChannelSplitter(2);
    const merge = ctx.createChannelMerger(2);
    this.bus.connect(reflected).connect(split);
    for (let side = 0; side < 2; side++) {
      const delay = ctx.createDelay(0.05), level = ctx.createGain();
      delay.delayTime.value = side ? 0.031 : 0.019;
      level.gain.value = side ? 0.085 : 0.11;
      split.connect(delay, side).connect(level).connect(merge, 0, 1 - side);
    }
    merge.connect(this.environment);
    this.ready = Promise.all(bank.map(name => this.load(name)));
  }

  load(name, path = 'assets/audio/' + name + '.mp3') {
    if (!this.loading.has(name)) {
      const request = fetch(path).then(response => {
        if (!response.ok) throw Error(response.status);
        return response.arrayBuffer();
      }).then(bytes => this.ctx.decodeAudioData(bytes)).then(buffer => {
        this.buffers.set(name, buffer);
        return buffer;
      }).catch(err => console.warn('[audio] Unable to load', name, err));
      this.loading.set(name, request);
    }
    return this.loading.get(name);
  }

  // Keep the listener at the origin looking down -Z. Transform world emitters
  // together so fast camera motion never leaves the listener behind the car.
  update(camera, underwater, inside) {
    camera.updateWorldMatrix(true, false);
    this.view.copy(camera.matrixWorldInverse);
    this.hasView = true;
    const cutoff = underwater ? 680 : inside ? 4200 : 20000;
    if (cutoff !== this.cutoff) {
      this.environment.frequency.setTargetAtTime(cutoff, this.ctx.currentTime, 0.09);
      this.cutoff = cutoff;
    }
    for (const voice of this.sources) this.place(voice);
  }

  place(voice, initial = false) {
    const { position, panner, air } = voice;
    const p = this.local;
    if (position) {
      p.set(position.x, position.y ?? 0, position.z).applyMatrix4(this.view);
      if (!Number.isFinite(p.lengthSq())) p.set(0, 0, -1);
    } else p.set(0, -0.15, -1.4); // Menu cues and previews
    const t = this.ctx.currentTime;
    const cutoff = Math.max(1200, 19000 / (1 + p.length() * 0.055));
    if (initial) {
      panner.positionX.value = p.x;
      panner.positionY.value = p.y;
      panner.positionZ.value = p.z;
      air.frequency.value = cutoff;
    } else {
      panner.positionX.setTargetAtTime(p.x, t, 0.012);
      panner.positionY.setTargetAtTime(p.y, t, 0.012);
      panner.positionZ.setTargetAtTime(p.z, t, 0.012);
      air.frequency.setTargetAtTime(cutoff, t, 0.055);
    }
  }

  emitter(position, refDistance = 3, rolloff = 0.75) {
    const ctx = this.ctx;
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = refDistance;
    panner.rolloffFactor = rolloff;
    const input = ctx.createGain(), air = lowpass(ctx, 19000);
    input.connect(air).connect(panner).connect(this.bus);
    const voice = { input, air, panner, position };
    this.sources.add(voice);
    this.place(voice, true);
    return voice;
  }

  remove(voice) {
    this.sources.delete(voice);
    this.shots.delete(voice);
    voice.source?.disconnect();
    voice.input.disconnect();
    voice.air.disconnect();
    voice.panner.disconnect();
  }

  start(name, position, volume, pitch, loop) {
    const source = this.ctx.createBufferSource();
    source.buffer = this.buffers.get(name);
    source.loop = loop;
    source.playbackRate.value = pitch;
    const voice = this.emitter(position, distances[name]);
    voice.source = source;
    voice.name = name;
    voice.input.gain.value = volume;
    source.connect(voice.input);
    source.onended = () => this.remove(voice);
    const vary = loop && (name === 'water' || name === 'wind' || name === 'road');
    source.start(0, vary ? Math.random() * source.buffer.duration : 0);
    return voice;
  }

  play(name, position, volume, pitch, follow = false) {
    if (!this.buffers.has(name) || volume <= 0 || this.shots.size >= 28) return;
    // Cull distant events before allocating a panner. Snapshot impact
    // coordinates before physics reuses a scratch vector.
    if (position && this.hasView) {
      const distance = this.local.set(position.x, position.y ?? 0, position.z).applyMatrix4(this.view).length();
      if (distance > (distances[name] || 3) * 22) return;
    }
    const point = !position || follow ? position : new Vector3(position.x, position.y ?? 0, position.z);
    this.shots.add(this.start(name, point, volume, pitch, false));
  }

  loop(key, name, position, volume, pitch) {
    let voice = this.loops.get(key);
    if (!(volume > 0.002)) return this.release(key);
    if (!voice) {
      if (!this.buffers.has(name)) return;
      voice = this.start(name, position, 0, pitch, true);
      this.loops.set(key, voice);
    }
    voice.position = position;
    const t = this.ctx.currentTime;
    voice.input.gain.setTargetAtTime(volume, t, name === 'water' ? 0.33 : 0.048);
    voice.source.playbackRate.setTargetAtTime(pitch, t, 0.085);
  }

  release(key) {
    const voice = this.loops.get(key);
    if (!voice) return;
    this.loops.delete(key);
    const t = this.ctx.currentTime;
    const fade = voice.name === 'water' ? 0.12 : 0.025;
    voice.input.gain.setTargetAtTime(0, t, fade);
    voice.source.stop(t + fade * 6);
  }

  clear() {
    for (const key of this.loops.keys()) this.release(key);
    for (const voice of this.shots) {
      voice.input.gain.setTargetAtTime(0, this.ctx.currentTime, 0.01);
      voice.source.stop(this.ctx.currentTime + 0.06);
    }
    this.shots.clear();
  }
}
