// Exercise the real clock and light transforms without a DOM or a live GPU.
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';

const files = {
  'engine.js': `
    import * as T from 'three';
    export const scene = new T.Scene(), skyGroup = new T.Group(), sunDisc = new T.Mesh();
    export const SUN_OFFSET = new T.Vector3(), sunLight = new T.DirectionalLight();
    export const hemiLight = new T.HemisphereLight(), rimLight = new T.DirectionalLight();
    export const AT = {on:false}, renderer = {}, realWindowGlassMat = null;
    export function invalidateShadows() {}
    skyGroup.add(sunDisc);
    scene.add(skyGroup);
  `,
  'weather.js': 'export const weatherUniforms = {}',
  'state.js': 'export const gameState = {settings:{graphics:"high"}}, hooks = {}',
  'wallDetail.js': 'export const glassUniforms = {uWdNight:{value:0}}'
};
registerHooks({
  resolve(id,ctx,next) {
    if (id !== 'three') return next(id,ctx);
    return {shortCircuit:true, url:new URL('../vendor/webgpu/three.webgpu.js',import.meta.url).href};
  },
  load(url,ctx,next) {
    const source = files[url.split('/').pop()];
    return source ? {shortCircuit:true,format:'module',source} : next(url,ctx);
  }
});
const T = await import('three');
const { skyGroup, sunDisc, sunLight, hemiLight, SUN_OFFSET } = await import('../js/engine.js');
const { initTimeCycle, setTimeOfDay } = await import('../js/timeCycle.js');
const { airUniforms } = await import('../js/renderDistance.js');
T.TextureLoader.prototype.load = () => new T.Texture();
skyGroup.position.set(-1830,510,1360);
initTimeCycle({startHour:0});
const previous = airUniforms.uAirSun.value.clone();
const facing = new T.Vector3();
let last = sunLight.intensity;
for (let minute = 1; minute <= 1440; minute++) {
  setTimeOfDay(minute/60);
  const dir = airUniforms.uAirSun.value;
  assert(Math.abs(dir.length() - 1) < 1e-6);
  assert(previous.distanceTo(dir) < .0044, 'orbital discontinuity');
  previous.copy(dir);
  assert(Math.abs(SUN_OFFSET.length() - 165) < 1e-5);
  assert(Math.abs(last - sunLight.intensity) < .2, 'key intensity jumped');
  last = sunLight.intensity;
  assert(hemiLight.intensity > .4);
  if (sunDisc.visible) assert(sunDisc.getWorldDirection(facing).dot(dir) < -.999);
}
setTimeOfDay(12);
assert(sunLight.intensity > 2 && sunDisc.material.opacity === 1);
setTimeOfDay(18 + 12 * Math.asin(.04) / Math.PI);
assert(!sunDisc.visible && sunLight.intensity < 1e-6);
setTimeOfDay(0);
assert(sunLight.color.b > sunLight.color.r && sunLight.intensity > .4);
console.log('Full-day solar orbit, twilight handoff and sky alignment passed');
