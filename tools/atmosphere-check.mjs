// Generate shaders without a browser. Pass --webgl to exercise the original
// material constructors and bottom-up readback path instead.
import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';

const native = !process.argv.includes('--webgl');
const build = native ? 'webgpu/three.webgpu.js' : 'three.module.js';
registerHooks({
  resolve(id, ctx, next) {
    if (id !== 'three') return next(id, ctx);
    return { shortCircuit: true, url: new URL('../vendor/' + build, import.meta.url).href };
  }
});
const T = await import('three');
const sky = await import('../js/gpuAtmosphere.js');
const weather = await import('../js/gpuWeather.js');
const { airUniforms } = await import('../js/renderDistance.js');
const { createBurstPool, createPlume } = await import('../js/particles.js');
const { writePixelsToCanvas } = await import('../js/renderCapture.js');

const scene = new T.Scene(), camera = new T.PerspectiveCamera();
const renderer = native ? new T.WebGPURenderer({ canvas: { width: 64, height: 64 } }) : null;
if (renderer) {
  // WGSLNodeBuilder only needs the enabled features and bind group cache.
  renderer.hasFeature = () => false;
  renderer._bindings = { getSharedBindGroup: group => group };
}
let count = 0;
function check(object) {
  const { material } = object;
  if (native) {
    assert(material.isNodeMaterial);
    const builder = new T.WGSLNodeBuilder(object, renderer);
    Object.assign(builder, { scene, camera, material });
    builder.context.material = material;
    builder.build();
    assert.match(builder.vertexShader, /@vertex/);
    assert.match(builder.fragmentShader, /@fragment/);
    assert.doesNotMatch(builder.vertexShader + builder.fragmentShader, /undefined|NaN/);
  } else {
    assert(material.isShaderMaterial || material.isPointsMaterial || material.isMeshBasicMaterial);
  }
  count++;
}

const uniforms = { ...airUniforms };
function addUniforms(keys, create) {
  for (const key of keys.split(' ')) uniforms[key] = { value: create() };
}
addUniforms('uTime uCloudCover uCloudDetail uRainIntensity uLightning uCloudStrength uRainGust uRainFallBase brightness uStarAlpha', () => 1);
addUniforms('uCloudWindOffset uWindDir uRainWindTravel', () => new T.Vector2());
addUniforms('uCloudLightDir uRainBoxCenter uSunDir', () => new T.Vector3());
addUniforms('uCloudFill uCloudKey uRainColor uSunGlowCol uMistColor ground', () => new T.Color());
const material = effect => sky.effectMaterial(effect, { uniforms, transparent: true, depthWrite: false });
const geo = new T.PlaneGeometry();
for (const effect of [sky.skyDomeNodes, sky.panoramaNodes, weather.canopyNodes, weather.mistNodes]) {
  check(new T.Mesh(geo, material(effect)));
}
if (native) {
  check(new T.Mesh(geo, material(weather.weatherPanoramaNodes)));
  const dome = material(sky.skyDomeNodes);
  const panorama = new T.RenderTarget(768,384,{type:T.HalfFloatType});
  const disc = sky.sunMaterial({color:0xffffff});
  sky.hdriDomeNodes(dome, panorama.texture, disc);
  assert(disc.transparent && disc.opacityNode);
  check(new T.Mesh(geo, disc));
  check(new T.Mesh(geo, dome));
  panorama.dispose();
}
check(new T.Mesh(geo, sky.sunMaterial({ color: 0xffffff })));
for (const [key, n] of Object.entries({ aOffset: 3, aSeed: 1, aSplash: 4, aSplashLife: 1 })) {
  geo.setAttribute(key, new T.InstancedBufferAttribute(new Float32Array(10 * n), n));
}
for (const effect of [sky.haloNodes, weather.rainNodes, weather.splashNodes, weather.crownNodes]) {
  check(new T.InstancedMesh(geo, material(effect), 10));
}
const stars = new T.BufferGeometry();
for (const [key, n] of Object.entries({ position: 3, aSize: 1, aPhase: 1 })) {
  stars.setAttribute(key, new T.BufferAttribute(new Float32Array(10 * n), n));
}
check(sky.pointCloud(stars, { color: 0xffffff, size: .14, transparent: true }));
check(sky.starField(stars, { uniforms }));
check(createPlume(true));
check(createPlume(false));
const holder = new T.Group();
const pool = createBurstPool(holder);
pool.spawn(0, 0, 0, 0xffca5c, 3);
pool.update(.01);
assert.equal(holder.children[0].geometry.instanceCount, 3);
check(holder.children[0]);

// Map pixels must be north-up, unpremultiplied and converted to sRGB.
const top = [128, 0, 0, 128], bottom = [0, 0, 64, 255];
const pixels = new Uint8Array(native ? [...top, ...bottom] : [...bottom, ...top]);
const image = { data: new Uint8ClampedArray(8) };
writePixelsToCanvas(pixels, 1, 2, null, image, true, true);
assert.deepEqual([...image.data], [255, 0, 0, 128, 0, 0, 137, 255]);
console.log(build, count, 'atmosphere and particle materials and map pixel conversion passed');
