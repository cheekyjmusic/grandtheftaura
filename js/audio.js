import { Vector3 } from 'three';
import { levelData } from './levelData.js';
import { AO, gameState, player } from './state.js';
import { ENGINE_SPECS, ENGINE_WORKLET_CODE, buildPulsePeriodicWave, buildSaturationCurve } from './engineSynth.js';
import { SpatialAudio } from './spatialAudio.js';
import { VehicleAudio } from './vehicleAudio.js';
import { playCustomAudio, stopCustomAudio } from './assets.js';

const DEFAULT_BGM_TRACKS = [
  'assets/audio/themesong1.mp3',
  'assets/audio/themesong2.mp3'
];

export class SoundEngine {
  constructor() {
    this._enabled = true;
    this.ctx = null;
    this.noiseBuffer = null;

    // Fallback oscillator/chuff nodes (also kept for API compatibility)
    this.engineOsc = null;
    this.enginePulseGain = null;
    this.engineSubOsc = null;
    this.engineSubGain = null;
    this.engineChuffSource = null;
    this.engineChuffFilter = null;
    this.engineChuffModOsc = null;
    this.engineChuffModDepth = null;
    this.engineChuffGain = null;
    this.engineShaper = null;
    this.engineFilter = null;
    this.engineGain = null;

    // Shared exhaust formant EQ + bass shelf + limiter bus
    this.enginePostIn = null;
    this.engineDcHpf = null;
    this.engineBassShelf = null;
    this.engineBodyPeak = null;
    this.engineBarkPeak = null;
    this.engineRaspPeak = null;
    this.engineCompressor = null;
    this.engineOutGain = null;
    this.engineVehicle = null;
    this.enginePosition = new Vector3();

    // Physical AudioWorklet node
    this.engineWorklet = null;
    this.engineWorkletGain = null;
    this._workletLoading = false;
    this._workletReady = false;
    this._workletFailed = false;

    this.engineModel = '';
    this.engineWaves = {};
    this.nextBackfire = 0;
    this._previewTimer = null;
    this._previewActive = false;

    this.crashes = new Map();
    this.underwater = false;
    this.sceneMode = 'menu';
    this.stepTimer = 0;
    this.stepLeft = false;

    this.customEngine = null;
    this.music = null;
    this.musicPath = '';

    this.bgmPlayer = null;
    this.bgmIndex = 0;
    this.bgmVolume = 0.05;
    this.bgmPlayPending = false;
  }

  get enabled() { return this._enabled; }

  set enabled(value) {
    this._enabled = Boolean(value);
    if (!this.mix) return;
    this.mix.master.gain.setTargetAtTime(this.enabled ? 1 : 0, this.ctx.currentTime, 0.012);
    if (!this.enabled) this.stopScene();
  }

  stopScene() {
    this.updateEngine(false, 0, false);
    this.cars.reset();
    this.mix.clear();
    this.underwater = false;
    this.crashes.clear();
  }

  playAt(name, position, volume = 1, pitch = 1) {
    if (!this.enabled || gameState.settings?.muted) return;
    if (!this.mix) this.unlock();
    const mix = this.mix;
    if (!mix) return;
    if (mix.buffers.has(name)) {
      mix.play(name, position, volume, pitch);
    } else {
      const time = performance.now();
      const point = position && new Vector3(position.x, position.y ?? 0, position.z);
      mix.loading.get(name)?.then(buffer => {
        if (buffer && this.enabled && performance.now() - time < 300) mix.play(name, point, volume, pitch);
      });
    }
  }

  loopAt(key, name, position, volume, pitch = 1) {
    if (!this.mix) return;
    const active = this.enabled && gameState.screen === 'playing' && this.sceneMode !== 'paused';
    this.mix.loop(key, name, position, active ? volume : 0, pitch);
  }

  custom(eventName, vol = 0.9, point = player) {
    const path = levelData.audioBindings?.[eventName];
    if (!this.enabled || !path || !this.mix) return false;
    const key = 'binding:' + path;
    this.mix.load(key, path);
    if (!this.mix.buffers.has(key)) return false;
    this.playAt(key, point, vol);
    return true;
  }

  customEngineStep(active, rpm, throttle) {
    const path = levelData.audioBindings && levelData.audioBindings.engineLoop;
    if (!path) {
      if (this.customEngine) {
        stopCustomAudio(this.customEngine);
        this.customEngineSource?.disconnect();
        this.customEngineSource = null;
        this.customEngine = null;
      }
      return false;
    }
    if (!this.enabled || !active) {
      if (this.customEngine && !this.customEngine.paused) this.customEngine.pause();
      return true;
    }
    if (!this.customEngine) {
      this.customEngine = playCustomAudio(path, 0.5, { loop: true });
      if (!this.customEngine) return false;
    } else if (this.customEngine.paused) {
      const p = this.customEngine.play();
      if (p && p.catch) p.catch(() => {});
    }
    if (this.engineBayFilter && !this.customEngineSource) {
      this.customEngineSource = this.ctx.createMediaElementSource(this.customEngine);
      this.customEngineSource.connect(this.engineBayFilter);
      this.customEngineSource.connect(this.exhaust);
    }
    // Disable pitch-preservation so playbackRate shifts engine pitch realistically.
    if ('preservesPitch' in this.customEngine) this.customEngine.preservesPitch = false;
    if ('mozPreservesPitch' in this.customEngine) this.customEngine.mozPreservesPitch = false;
    if ('webkitPreservesPitch' in this.customEngine) this.customEngine.webkitPreservesPitch = false;

    const safeRpm = Number.isFinite(rpm) ? Math.max(0, Math.min(9500, rpm)) : 0;
    const thr = typeof throttle === 'number' ? Math.max(0, Math.min(1, throttle)) : (throttle ? 1 : 0);
    const ratio = safeRpm / 8000;
    this.customEngine.playbackRate = 0.6 + ratio * 1.5;
    this.customEngine.volume = Math.min(1, 0.25 + thr * 0.22 + ratio * 0.42);
    return true;
  }

  setMusicVolume(volume) {
    this.bgmVolume = Math.max(0, Math.min(1, volume));
    if (this.bgmPlayer) this.bgmPlayer.volume = this.bgmVolume;
    if (this.music) this.music.volume = this.bgmVolume;
  }

  _ensureBgmPlayer() {
    if (this.bgmPlayer || typeof Audio === 'undefined') return;
    const audio = new Audio();
    audio.preload = 'auto';
    audio.volume = this.bgmVolume;
    audio.src = DEFAULT_BGM_TRACKS[this.bgmIndex];

    audio.addEventListener('ended', () => {
      this.bgmIndex = (this.bgmIndex + 1) % DEFAULT_BGM_TRACKS.length;
      audio.src = DEFAULT_BGM_TRACKS[this.bgmIndex];
      audio.volume = this.bgmVolume;
      if (this.enabled && gameState.screen === 'playing') {
        const p = audio.play();
        if (p && p.catch) p.catch(() => {});
      }
    });

    this.bgmPlayer = audio;
  }

  updateMusic() {
    const customPath = levelData.audioBindings && levelData.audioBindings.bgMusic;
    const want = this.enabled && gameState.screen === 'playing';

    if (customPath) {
      if (this.bgmPlayer && !this.bgmPlayer.paused) this.bgmPlayer.pause();
      if (this.music && this.musicPath !== customPath) {
        stopCustomAudio(this.music);
        this.music = null;
      }
      if (want) {
        if (!this.music) {
          this.music = playCustomAudio(customPath, 0.35, { loop: true });
          this.musicPath = customPath;
        } else if (this.music.paused) {
          const p = this.music.play();
          if (p && p.catch) p.catch(() => {});
        }
      } else if (this.music && !this.music.paused) {
        this.music.pause();
      }
      return;
    }

    if (this.music) {
      stopCustomAudio(this.music);
      this.music = null;
      this.musicPath = '';
    }

    if (want) {
      this._ensureBgmPlayer();
      if (!this.bgmPlayer) return;
      this.bgmPlayer.volume = this.bgmVolume;
      if (this.bgmPlayer.paused && !this.bgmPlayPending) {
        this.bgmPlayPending = true;
        const p = this.bgmPlayer.play();
        if (p && p.then) {
          p.then(() => { this.bgmPlayPending = false; })
           .catch(() => { this.bgmPlayPending = false; });
        } else {
          this.bgmPlayPending = false;
        }
      }
    } else if (this.bgmPlayer && !this.bgmPlayer.paused) {
      this.bgmPlayer.pause();
    }
  }

  previewEvent(eventName) {
    this.unlock();
    const path = levelData.audioBindings && levelData.audioBindings[eventName];
    if (path) {
      const node = playCustomAudio(path, 0.9, { loop: false });
      if (node) {
        if (eventName === 'bgMusic' || eventName === 'engineLoop') setTimeout(() => stopCustomAudio(node), 3500);
        return true;
      }
    }
    switch (eventName) {
      case 'punch': this.hit(); break;
      case 'batSwing': this.playAt('swingFast'); break;
      case 'hotdogFire': this.wienerShot(); break;
      case 'pickup': this.pickup(); break;
      case 'carHorn': this.horn(); break;
      case 'footstep': this.footstep('concrete', false); break;
      case 'engineLoop':
        this._previewEngineRev();
        break;
      case 'bgMusic':
        this._ensureBgmPlayer();
        if (this.bgmPlayer?.paused) {
          this.bgmPlayer.play().catch(() => {});
          setTimeout(() => { if (gameState.screen !== 'playing') this.bgmPlayer.pause(); }, 3500);
        }
        break;
      default: this.uiClick();
    }
    return false;
  }

  _previewEngineRev() {
    if (this._previewTimer) {
      clearInterval(this._previewTimer);
      this._previewTimer = null;
    }
    this._previewActive = true;
    const start = performance.now();
    const vehicle = { model: 'mustang' };
    this._previewTimer = setInterval(() => {
      const elapsed = (performance.now() - start) / 1000;
      if (elapsed >= 3.2 || !this.enabled) {
        clearInterval(this._previewTimer);
        this._previewTimer = null;
        this._previewActive = false;
        this.updateEngine(false, 0, 0, false, vehicle, 0, false);
        return;
      }
      let rpm = 820;
      let thr = 0;
      let backfire = false;
      if (elapsed < 0.45) {
        rpm = 820;
        thr = 0;
      } else if (elapsed < 1.85) {
        const u = (elapsed - 0.45) / 1.4;
        rpm = 820 + Math.pow(u, 0.85) * 5800;
        thr = 1;
      } else if (elapsed < 2.2) {
        rpm = 6620 - (elapsed - 1.85) * 5200;
        thr = 0;
        if (elapsed < 1.93) backfire = true;
      } else {
        rpm = Math.max(850, 4800 - (elapsed - 2.2) * 3900);
        thr = 0;
      }
      this.updateEngine(true, rpm, thr, false, vehicle, Math.min(1, rpm / 7000), backfire);
    }, 33);
  }

  _applyEngineEQ(model) {
    if (!this.ctx || !this.engineBassShelf) return;
    const spec = ENGINE_SPECS[model] || ENGINE_SPECS.default;
    const eq = spec.eq;
    const t = this.ctx.currentTime;
    this.engineBassShelf.frequency.setTargetAtTime(eq.shelfFc, t, 0.04);
    this.engineBassShelf.gain.setTargetAtTime(eq.shelfDb, t, 0.04);
    this.engineBodyPeak.frequency.setTargetAtTime(eq.bodyFc, t, 0.04);
    this.engineBodyPeak.Q.setTargetAtTime(eq.bodyQ, t, 0.04);
    this.engineBodyPeak.gain.setTargetAtTime(eq.bodyDb, t, 0.04);
    this.engineBarkPeak.frequency.setTargetAtTime(eq.barkFc, t, 0.04);
    this.engineBarkPeak.Q.setTargetAtTime(eq.barkQ, t, 0.04);
    this.engineBarkPeak.gain.setTargetAtTime(eq.barkDb, t, 0.04);
    this.engineRaspPeak.frequency.setTargetAtTime(eq.raspFc, t, 0.04);
    this.engineRaspPeak.Q.setTargetAtTime(eq.raspQ, t, 0.04);
    this.engineRaspPeak.gain.setTargetAtTime(eq.raspDb, t, 0.04);
  }

  _initEngineWorklet() {
    if (
      !this.ctx ||
      !this.enginePostIn ||
      this._workletLoading ||
      this._workletReady ||
      this._workletFailed ||
      !this.ctx.audioWorklet ||
      typeof Blob === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return;
    }
    this._workletLoading = true;
    let blobUrl = '';
    try {
      const blob = new Blob([ENGINE_WORKLET_CODE], { type: 'application/javascript' });
      blobUrl = URL.createObjectURL(blob);
    } catch {
      this._workletLoading = false;
      this._workletFailed = true;
      return;
    }
    this.ctx.audioWorklet.addModule(blobUrl)
      .then(() => {
        if (!this.ctx || !this.enginePostIn) return;
        const node = new AudioWorkletNode(this.ctx, 'realistic-engine-processor', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2]
        });
        const g = this.ctx.createGain();
        g.gain.value = 1.0;
        node.connect(g).connect(this.enginePostIn);
        node.onprocessorerror = () => {
          node.disconnect();
          this.engineWorklet = null;
          this._workletReady = false;
          this._workletFailed = true;
        };
        this.engineWorklet = node;
        this.engineWorkletGain = g;
        this._workletReady = true;
        if (this.engineModel) {
          node.port.postMessage({ type: 'model', model: this.engineModel });
        }
        // Smoothly crossfade out the fallback synth once the worklet is live.
        if (this.engineGain) {
          this.engineGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
        }
      })
      .catch(() => {
        this._workletFailed = true;
      })
      .finally(() => {
        this._workletLoading = false;
        if (blobUrl) {
          try { URL.revokeObjectURL(blobUrl); } catch {}
        }
      });
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    if (this.bgmPlayer && this.bgmPlayer.paused && this.enabled && gameState.screen === 'playing' && !this.bgmPlayPending) {
      this.bgmPlayPending = true;
      const p = this.bgmPlayer.play();
      if (p && p.then) {
        p.then(() => { this.bgmPlayPending = false; })
         .catch(() => { this.bgmPlayPending = false; });
      } else {
        this.bgmPlayPending = false;
      }
    }

    if (this.ctx && !this.mix) {
      this.mix = new SpatialAudio(this.ctx);
      this.cars = new VehicleAudio(this.mix);
      this.mix.master.gain.value = this.enabled ? 1 : 0;
      for (const [key, path] of Object.entries(levelData.audioBindings || {})) {
        if (path && key !== 'bgMusic' && key !== 'engineLoop') this.mix.load('binding:' + path, path);
      }
    }
    // Combustion noise for the engine fallback only.
    if (this.ctx && !this.noiseBuffer) {
      const length = Math.floor(this.ctx.sampleRate * 1.5);
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2 + white * 0.18) * 1.35;
      }
      this.noiseBuffer = buffer;
    }

    if (this.ctx && !this.enginePostIn) {
      // Shared exhaust formant EQ + bass shelf + limiter bus (prevents clipping while boosting bass).
      this.enginePostIn = this.ctx.createGain();
      // Worklet channels carry intake and exhaust separately. Duplicate
      // mono fallback inputs across both channels before applying the EQ.
      this.enginePostIn.channelCountMode = 'explicit';
      this.enginePostIn.channelCount = 2;

      this.engineDcHpf = this.ctx.createBiquadFilter();
      this.engineDcHpf.type = 'highpass';
      this.engineDcHpf.frequency.value = 28;
      this.engineDcHpf.Q.value = 0.707;

      this.engineBassShelf = this.ctx.createBiquadFilter();
      this.engineBassShelf.type = 'lowshelf';
      this.engineBassShelf.frequency.value = 115;
      this.engineBassShelf.gain.value = 6.5;

      this.engineBodyPeak = this.ctx.createBiquadFilter();
      this.engineBodyPeak.type = 'peaking';
      this.engineBodyPeak.frequency.value = 102;
      this.engineBodyPeak.Q.value = 1.2;
      this.engineBodyPeak.gain.value = 4.0;

      this.engineBarkPeak = this.ctx.createBiquadFilter();
      this.engineBarkPeak.type = 'peaking';
      this.engineBarkPeak.frequency.value = 640;
      this.engineBarkPeak.Q.value = 1.1;
      this.engineBarkPeak.gain.value = 5.0;

      this.engineRaspPeak = this.ctx.createBiquadFilter();
      this.engineRaspPeak.type = 'peaking';
      this.engineRaspPeak.frequency.value = 1750;
      this.engineRaspPeak.Q.value = 1.4;
      this.engineRaspPeak.gain.value = 3.5;

      this.engineCompressor = this.ctx.createDynamicsCompressor();
      this.engineCompressor.threshold.value = -13;
      this.engineCompressor.knee.value = 12;
      this.engineCompressor.ratio.value = 4.5;
      this.engineCompressor.attack.value = 0.004;
      this.engineCompressor.release.value = 0.14;

      this.engineOutGain = this.ctx.createGain();
      this.engineOutGain.gain.value = 0.95;

      // The cabin attenuates high frequencies and rear exhaust separately.
      this.engineBayFilter = this.ctx.createBiquadFilter();
      this.engineBayFilter.type = 'lowpass';
      this.engineBayFilter.frequency.value = 5200;
      this.engineBayFilter.Q.value = 0.55;
      this.bay = this.mix.emitter(null, 2.4, 0.36);
      this.tail = this.mix.emitter(null, 3.1, 0.42);
      this.tailPosition = new Vector3();
      this.exhaust = this.ctx.createBiquadFilter();
      this.exhaust.type = 'lowpass';
      this.exhaust.frequency.value = 2400;
      this.exhaust.Q.value = -2;
      const stems = this.ctx.createChannelSplitter(2);
      this.engineOutGain.connect(stems);
      stems.connect(this.engineBayFilter, 0);
      stems.connect(this.exhaust, 1);
      this.engineBayFilter.connect(this.bay.input);
      this.exhaust.connect(this.tail.input);
      this.bay.input.gain.value = 0.68;
      this.tail.input.gain.value = 0.55;

      this.enginePostIn
        .connect(this.engineDcHpf)
        .connect(this.engineBassShelf)
        .connect(this.engineBodyPeak)
        .connect(this.engineBarkPeak)
        .connect(this.engineRaspPeak)
        .connect(this.engineCompressor)
        .connect(this.engineOutGain);
    }

    if (this.ctx && !this.engineOsc) {
      // Upgraded synchronous Web Audio fallback (real DFT pulse wave + firing-rate chuff + saturation).
      this.engineOsc = this.ctx.createOscillator();
      this.enginePulseGain = this.ctx.createGain();
      this.engineSubOsc = this.ctx.createOscillator();
      this.engineSubGain = this.ctx.createGain();

      this.engineChuffSource = this.ctx.createBufferSource();
      this.engineChuffSource.buffer = this.noiseBuffer;
      this.engineChuffSource.loop = true;
      this.engineChuffFilter = this.ctx.createBiquadFilter();
      this.engineChuffFilter.type = 'bandpass';
      this.engineChuffFilter.frequency.value = 680;
      this.engineChuffFilter.Q.value = 0.78;
      this.engineChuffGain = this.ctx.createGain();
      this.engineChuffGain.gain.value = 0.22;
      this.engineChuffModOsc = this.ctx.createOscillator();
      this.engineChuffModOsc.type = 'sawtooth';
      this.engineChuffModOsc.frequency.value = 50;
      this.engineChuffModDepth = this.ctx.createGain();
      this.engineChuffModDepth.gain.value = 0.35;

      this.engineShaper = this.ctx.createWaveShaper();
      this.engineShaper.curve = buildSaturationCurve(3.4, 0.22);
      this.engineShaper.oversample = '2x';

      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 950;
      this.engineFilter.Q.value = 0.9;

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;

      this.engineOsc.frequency.value = 6.7;
      this.enginePulseGain.gain.value = 0.85;
      this.engineSubOsc.type = 'triangle';
      this.engineSubOsc.frequency.value = 53.3;
      this.engineSubGain.gain.value = 0.32;

      this.engineOsc.connect(this.enginePulseGain).connect(this.engineShaper);
      this.engineSubOsc.connect(this.engineSubGain).connect(this.engineShaper);

      this.engineChuffSource.connect(this.engineChuffFilter).connect(this.engineChuffGain).connect(this.engineShaper);
      this.engineChuffModOsc.connect(this.engineChuffModDepth).connect(this.engineChuffGain.gain);

      this.engineShaper.connect(this.engineFilter).connect(this.engineGain).connect(this.enginePostIn);

      this.engineOsc.start();
      this.engineSubOsc.start();
      this.engineChuffSource.start();
      this.engineChuffModOsc.start();
    }

    this._initEngineWorklet();
  }

  updateScene(camera, vehicles, dt, studio = false, focused = true) {
    if (!this.mix) return;
    const mode = studio ? 'studio' : gameState.screen === 'playing' && focused ? 'play' : 'paused';
    if (mode !== this.sceneMode) {
      if (mode !== 'play' || this.sceneMode === 'studio') this.stopScene();
      this.sceneMode = mode;
    }
    const playing = this.enabled && mode === 'play';
    const active = playing && gameState.inCar ? vehicles[gameState.activeCarIndex] : null;
    const inside = active && !gameState.thirdPerson && !active.isMotorcycle && !active.isBicycle && !active.entryAnim;
    if (playing) this.cars.update(camera.position, vehicles, AO.cars, active, dt);
    const v = this.engineVehicle;
    if (v && v !== active) this.updateEngine(false, 0, false);
    if (v && v === active) {
      // Forward is +Z. The mid-engine coupe and the bus carry their motors aft.
      const axle = Math.abs(v.wheelPivots?.[0]?.position.z ?? 1.45);
      const z = v.isBus ? -3.6 : v.isMotorcycle ? 0 : v.isTank ? -1.8 :
        v.model === 'ambulance' ? 2.67 : v.isSupercar ? -0.8 : axle;
      this.bay.position = v.chassis.localToWorld(this.enginePosition.set(0, v.isSemiTruck ? 1 : 0.63, z));
      this.tail.position = v.chassis.localToWorld(this.tailPosition.set(0, 0.36, -axle - 0.54));
      const t = this.ctx.currentTime;
      this.bay.input.gain.setTargetAtTime(inside ? 0.64 : 0.54, t, 0.07);
      this.tail.input.gain.setTargetAtTime(inside ? 0.26 : 0.79, t, 0.07);
      this.engineBayFilter.frequency.setTargetAtTime(inside ? 2300 : 7600, t, 0.06);
      this.exhaust.frequency.setTargetAtTime(inside ? 940 : 3900, t, 0.06);
    } else if (this._previewActive) {
      this.bay.position = this.tail.position = null;
    }
    this.mix.update(camera, playing && this.underwater, inside);
  }

  updateDriving(v, inputs) {
    if (this.enabled && this.cars && gameState.screen === 'playing') this.cars.drive(v, inputs);
  }

  updateEngine(active, rpm, throttle, onLimiter = false, vehicle, speedRatio = 0, backfire = false) {
    if (!vehicle && !active) this.cars?.park();
    const thrVal = typeof throttle === 'number' ? Math.max(0, Math.min(1, throttle)) : (throttle ? 1 : 0);
    const safeSpeed = Number.isFinite(speedRatio) ? Math.max(0, Math.min(1, speedRatio)) : 0;
    const rawRpm = Number.isFinite(rpm) ? Math.max(0, Math.min(9500, rpm)) : 0;
    const effRpm = active ? Math.max(580, rawRpm) : 0;

    this.engineVehicle = active && this.enabled && vehicle?.chassis ? vehicle : null;
    const custom = this.customEngineStep(active, effRpm, thrVal);
    if (!this.ctx || !this.engineGain) return;
    const t = this.ctx.currentTime;

    if (custom || !this.enabled || !active) {
      this.engineGain.gain.setTargetAtTime(0, t, 0.05);
      if (this._workletReady && this.engineWorklet) {
        this.engineWorklet.parameters.get('active').setValueAtTime(0, t);
      }
      return;
    }

    const rawModel = vehicle?.isMotorcycle ? 'motorcycle' : vehicle?.isSupercar ? 'supercar' :
      vehicle?.isTank ? 'default' : (vehicle?.model || 'default');
    const model = Object.prototype.hasOwnProperty.call(ENGINE_SPECS, rawModel) ? rawModel : 'default';
    const spec = ENGINE_SPECS[model];

    if (model !== this.engineModel) {
      this.engineModel = model;
      this._applyEngineEQ(model);

      if (this.engineOsc) {
        this.engineWaves[model] ??= buildPulsePeriodicWave(this.ctx, model);
        this.engineOsc.setPeriodicWave(this.engineWaves[model]);
        // Jump fallback pitch immediately on swap to avoid cross-model pitch glide chirps.
        const cycleHz = (effRpm * spec.rpmScale) / 120;
        this.engineOsc.frequency.cancelScheduledValues(t);
        this.engineOsc.frequency.setValueAtTime(cycleHz, t);
        this.engineSubOsc.frequency.cancelScheduledValues(t);
        this.engineSubOsc.frequency.setValueAtTime(cycleHz * spec.fireMul, t);
        this.engineChuffModOsc.frequency.cancelScheduledValues(t);
        this.engineChuffModOsc.frequency.setValueAtTime(cycleHz * spec.fireMul, t);
        this.engineChuffFilter.frequency.setTargetAtTime(spec.chuffFc, t, 0.03);
        this.engineChuffFilter.Q.setTargetAtTime(spec.chuffQ, t, 0.03);
      }

      if (this._workletReady && this.engineWorklet) {
        this.engineWorklet.port.postMessage({ type: 'model', model });
      }
    }

    // Primary path: physical cylinder-pulse AudioWorklet synthesizer.
    if (this._workletReady && this.engineWorklet) {
      const params = this.engineWorklet.parameters;
      params.get('active').setValueAtTime(1, t);
      params.get('rpm').setValueAtTime(effRpm, t);
      params.get('throttle').setValueAtTime(thrVal, t);
      params.get('speedRatio').setValueAtTime(safeSpeed, t);
      params.get('limiter').setValueAtTime(onLimiter ? 1 : 0, t);

      // Keep fallback muted once AudioWorklet is active.
      this.engineGain.gain.setTargetAtTime(0, t, 0.04);

      if (backfire && t >= this.nextBackfire) {
        this.nextBackfire = t + 0.44;
        this.engineWorklet.port.postMessage({ type: 'backfire', intensity: 1.0 });
      }
      return;
    }

    // Synchronous fallback path (file://, strict CSP, or during initial worklet load).
    const rpmRatio = Math.max(0, Math.min(1.15, effRpm / 8000));
    const cycleHz = (effRpm * spec.rpmScale) / 120;
    const fireHz = cycleHz * spec.fireMul;
    const cutoff = Math.min(
      this.ctx.sampleRate * 0.38,
      spec.lpBase + rpmRatio * spec.lpRpm + thrVal * spec.lpThr
    );
    const limiterCut = onLimiter && Math.sin(t * spec.limiterHz * 2 * Math.PI) > 0.04 ? 0.14 : 1.0;
    const chuffLevel = (0.18 + thrVal * 0.36) * spec.chuffMix * 0.28;
    const vol = spec.outGain * 0.34 * (0.68 + thrVal * 0.34 + rpmRatio * 0.18);

    this.engineOsc.frequency.setTargetAtTime(cycleHz, t, 0.025);
    this.enginePulseGain.gain.setTargetAtTime(0.82 + thrVal * 0.22, t, 0.03);
    this.engineSubOsc.frequency.setTargetAtTime(fireHz, t, 0.025);
    this.engineSubGain.gain.setTargetAtTime(0.28 + thrVal * 0.14, t, 0.03);
    this.engineChuffModOsc.frequency.setTargetAtTime(fireHz, t, 0.025);
    this.engineChuffGain.gain.setTargetAtTime(chuffLevel, t, 0.03);
    this.engineFilter.frequency.setTargetAtTime(cutoff, t, 0.03);
    // Use faster attack on limiter cut so the stutter actually punches instead of mushing out.
    this.engineGain.gain.setTargetAtTime(vol * limiterCut, t, onLimiter ? 0.008 : 0.035);

    if (backfire && t >= this.nextBackfire) {
      this.mustangBackfire(t);
    }
  }

  mustangBackfire(t) {
    if (!this.ctx || !this.noiseBuffer) return;
    const now = typeof t === 'number' ? t : this.ctx.currentTime;
    if (this._workletReady && this.engineWorklet) {
      this.nextBackfire = now + 0.44;
      this.engineWorklet.port.postMessage({ type: 'backfire', intensity: 1.0 });
      return;
    }
    this.nextBackfire = now + 0.44;
    const dest = this.enginePostIn || this.ctx.destination;

    // 1. Sharp multi-pop exhaust crackle with proper per-pop anchor points.
    const noise = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const envelope = this.ctx.createGain();
    noise.buffer = this.noiseBuffer;
    noise.loop = true;
    filter.type = 'lowpass';
    filter.Q.value = 1.6;
    filter.frequency.setValueAtTime(3200, now);
    filter.frequency.exponentialRampToValueAtTime(210, now + 0.16);
    envelope.gain.setValueAtTime(0.001, now);

    let at = now;
    for (let i = 0; i < 6; i++) {
      const peak = i === 0 ? 0.72 : (0.14 + Math.random() * 0.24) * (1 - i / 7);
      envelope.gain.setValueAtTime(0.001, at);
      envelope.gain.linearRampToValueAtTime(peak, at + 0.003);
      envelope.gain.exponentialRampToValueAtTime(0.001, at + 0.040);
      at += 0.044 + Math.random() * 0.034;
    }
    noise.connect(filter).connect(envelope).connect(dest);
    const maxOffset = Math.max(0, this.noiseBuffer.duration - 0.5);
    noise.start(now, Math.random() * maxOffset);
    noise.stop(at + 0.02);

    // 2. Chest-thumping sub-bass exhaust boom on the initial crack.
    const boom = this.ctx.createOscillator();
    const boomGain = this.ctx.createGain();
    boom.type = 'triangle';
    boom.frequency.setValueAtTime(135, now);
    boom.frequency.exponentialRampToValueAtTime(38, now + 0.12);
    boomGain.gain.setValueAtTime(0.45, now);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    boom.connect(boomGain).connect(dest);
    boom.start(now);
    boom.stop(now + 0.15);
  }

  forestCall(volume) {
    const angle = Math.random() * Math.PI * 2;
    const point = { x: player.x + 10 * Math.sin(angle), y: player.y + 5, z: player.z + 10 * Math.cos(angle) };
    this.playAt('bird', point, volume * 0.65, 0.78 + Math.random() * 0.44);
  }

  growl(position = player) { this.playAt('growl', position, 0.8, 0.9 + Math.random() * 0.18); }

  footstep(surface = 'concrete', sprinting = false) {
    if (this.custom('footstep', sprinting ? 0.32 : 0.22)) return;
    this.stepLeft = !this.stepLeft;
    const soft = surface === 'grass' || surface === 'sand' || surface === 'dirt';
    const clip = soft ? 'stepSoft' : surface === 'metal' ? 'stepMetal' : this.stepLeft ? 'step1' : 'step2';
    const offset = this.stepLeft ? -0.19 : 0.19;
    const point = { x: player.x + Math.cos(player.yaw) * offset, y: player.y, z: player.z - Math.sin(player.yaw) * offset };
    this.playAt(clip, point, sprinting ? 0.46 : 0.31, (sprinting ? 1.02 : 0.93) + Math.random() * 0.12);
  }

  updateFootsteps(dt, moving, sprinting = false, grounded = true, surface = 'concrete') {
    if (!this.enabled || !moving || !grounded) {
      this.stepTimer = Math.min(this.stepTimer, 0.09);
      return;
    }
    this.stepTimer -= dt;
    if (this.stepTimer <= 0) {
      this.footstep(surface, sprinting);
      this.stepTimer = sprinting ? 0.31 : 0.46;
    }
  }

  uiClick() { this.playAt('click', null, 0.33); }
  swing(position = player) {
    if (!this.custom(gameState.activeRightWeapon === 'fists' ? 'punch' : 'batSwing', 0.8, position)) {
      this.playAt('swingFast', position, 0.7, 0.91 + Math.random() * 0.16);
    }
  }
  hit(position = player) { this.playAt('hit', position, 0.7, 0.86 + Math.random() * 0.26); }
  metalClang(position = player) { this.playAt('metal', position, 0.75); }
  wienerShot(position = player) {
    if (!this.custom('hotdogFire', 0.8, position)) this.playAt('pulse', position, 0.48, 1.3);
  }
  wienerSplat(position = player) { this.playAt('splat', position, 0.58); }
  explosion(position = player) { this.playAt('blast', position, 1.32, 0.91 + Math.random() * 0.12); }
  splash(position, intensity = 1) { this.playAt('splash', position, intensity, 1.24 - intensity * 0.35); }
  smash(position = player) { this.playAt('smash', position, 0.84, 0.85 + Math.random() * 0.25); }
  mantle() { this.playAt('stepSoft', player, 0.37, 0.76); }
  throw(position = player) { this.playAt('swingSlow', position, 0.55); }
  elevatorDing() { this.playAt('ding', player, 0.47); }
  pickup(position = player) {
    if (!this.custom('pickup', 0.8, position)) this.playAt('pickup', position, 0.46);
  }
  heal() { this.playAt('heal', player, 0.45); }
  damage() { this.playAt('hurt', player, 0.78); }
  shift(position = player) { this.playAt('gear', position, 0.53, 0.94 + Math.random() * 0.13); }

  crash(position, severity) {
    if (!this.enabled || !this.ctx || !position) return;
    // Merge repeated impulses from one contact patch, not unrelated collisions.
    const t = this.ctx.currentTime;
    const key = Math.round(position.x / 5) + '/' + Math.round(position.z / 5);
    for (const [cell, event] of this.crashes) if (event.time + 0.24 < t) this.crashes.delete(cell);
    const prev = this.crashes.get(key);
    if (prev && severity <= prev.severity + 0.24) return;
    this.crashes.set(key, { time: t, severity });
    this.playAt(severity > 0.48 ? 'crash' : 'dent', position,
      0.25 + 0.95 * severity, 1.12 - 0.24 * severity + Math.random() * 0.1);
  }

  horn(position = this.cars?.driver ?? player) {
    if (!this.custom('carHorn', 0.9, position)) {
      this.playAt('horn', position, 0.64, position.isBus || position.isSemiTruck ? 0.69 : 0.96 + Math.random() * 0.08);
    }
  }
  sleepChime(position = player) { this.playAt('sleep', position, 0.42); }
  meteorDive() { this.playAt('dive', player, 0.8); }
  meteorImpact() { this.playAt('blast', player, 1.05, 0.68); }
}

export const sfx = new SoundEngine();
