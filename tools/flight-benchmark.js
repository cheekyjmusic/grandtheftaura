// Run inside a fresh game instance. No save, user input or debug render overrides.
import { renderer, applyGraphicsTier } from '../js/engine.js';
import { getCurrentEffectiveRD } from '../js/renderDistance.js';
import { gameState, player, terrainH } from '../js/state.js';
import { AIRFIELD, boardJet, getJetState } from '../js/aircraft.js';
import { setScreen } from '../js/ui.js';
import { sfx } from '../js/audio.js';

const output = parent.document.querySelector('pre');
const print = line => { output.textContent += '\n' + line; };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function measure(label, seconds) {
  const result = await window.auraSample(label, seconds);
  const { frames, fps, low1, p95 } = result;
  const mean = key => frames.reduce((n, f) => n + f[key], 0) / frames.length;
  const { width, height } = frames.at(-1);
  if (getCurrentEffectiveRD() !== 1200 || gameState.settings.graphics !== 'high') throw Error('Unexpected graphics settings');
  print(`${label}  ${fps.toFixed(1)} FPS   1% low ${low1.toFixed(1)}   p95 ${p95.toFixed(1)} ms`);
  print(`  ${width}×${height}   ${Math.round(mean('calls'))} draws   ${Math.round(mean('triangles'))} triangles`);
  print(`  Simulation ${mean('simulation').toFixed(1)} ms   submission ${mean('submission').toFixed(1)} ms`);
  if (frames.at(-1).gpuMs) {
    const timings = frames.map(f=>f.gpuMs).filter(Number.isFinite).sort((a,b)=>a-b);
    print(`  Median sampled GPU time ${timings[timings.length >> 1].toFixed(1)} ms`);
  }
}

async function run() {
  gameState.settings.sfx = sfx.enabled = false;
  gameState.settings.renderDistance = 1200;
  if (gameState.settings.graphics !== 'high') applyGraphicsTier('high');
  print(`${renderer.isWebGPURenderer ? 'WebGPU' : 'WebGL'}   viewport ${innerWidth}×${innerHeight}`);
  setScreen('playing');
  Object.assign(player, { x:0, y:terrainH(0,45)+.02, z:45, yaw:0 });
  await wait(4000);
  await measure('Plaza', 6);
  Object.assign(player, { x:AIRFIELD.spawnX, y:AIRFIELD.y, z:AIRFIELD.rz });
  if (!boardJet()) throw Error('Could not board jet');
  const jet = getJetState();
  jet.pos.set(850,156,-187);
  Object.assign(jet, { ground:false, speed:130, throttle:130/jet.specs.maxSpeed, agl:120 });
  await wait(1000);
  await measure('Forest flight', 6);
  if (!jet.flying || jet.dead) throw Error('Flight interrupted');
  print(`Finished at x = ${Math.round(jet.pos.x)} m`);
}

window.addEventListener('game-ready', () => {
  run().catch(error => print('Failed — ' + error.message)).finally(() => window.frameElement.remove());
}, { once:true });
