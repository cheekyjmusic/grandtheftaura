import { TSL } from './gpu.js';
import { panoramaNodes, skyRadianceNode } from './gpuAtmosphere.js';

// Clouds and mist both use filtered lattice noise. The mist wraps once
// around the camera, so the hash for that field repeats every 16 cells.
const noise = /* wgsl */ `
fn weatherNoise(p: vec2f, periodic: bool) -> f32 {
  let i = floor(p);
  let t = fract(p);
  let f = t * t * (3. - 2. * t);
  let a = weatherHash(i, periodic);
  let b = weatherHash(i + vec2f(1., 0.), periodic);
  let c = weatherHash(i + vec2f(0., 1.), periodic);
  let d = weatherHash(i + 1., periodic);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
fn weatherHash(cell: vec2f, periodic: bool) -> f32 {
  var p: vec2f;
  if (periodic) {
    let wrapped = vec2f(cell.x - floor(cell.x / 16.) * 16., cell.y);
    p = fract(wrapped * vec2f(123.34, 456.21));
    p += dot(p, p + 45.32);
  } else {
    p = fract(cell * vec2f(234.34, 435.345));
    p += dot(p, p + 34.23);
  }
  return fract(p.x * p.y);
}`;

const canopy = /* wgsl */ `
fn canopy(dir: vec3f, sky: vec3f, wind: vec2f, cover: f32, detail: f32, rain: f32, flash: f32,
          lightDir: vec3f, ambient: vec3f, key: vec3f, strength: f32) -> vec4f {
  if (dir.y <= .015) { discard; }
  let skyUV = 5.4 * dir.xz / (1. + dir.y) + wind;
  let warp = vec2f(weatherNoise(skyUV * .65, false), weatherNoise(skyUV * .65 + vec2f(5.2, 1.3), false));
  let base = skyUV + (warp - .5) * .82;
  let rot = mat2x2f(1.632, -1.224, 1.224, 1.632);
  let coarse = .52 * weatherNoise(base, false);
  var p = rot * base + vec2f(1.7, 9.2);
  var field = coarse + .26 * weatherNoise(p, false);
  let threshold = mix(.69, .22, cover);
  // Reject clear sky before evaluating finer octaves. Even their maximum
  // possible contribution cannot reach the cloud base here.
  if (field + .22 <= threshold) { discard; }
  p = rot * p + vec2f(1.7, 9.2);
  field += .13 * weatherNoise(p, false);
  p = rot * p + vec2f(1.7, 9.2);
  field += .065 * weatherNoise(p, false);
  if (field + .025 <= threshold) { discard; }
  var wisps = 0.;
  if (detail > 0.) {
    // Slight wind shear moves the thin edges relative to the main body.
    wisps = weatherNoise(rot * p + vec2f(1.7, 9.2) + wind * .7, false) - .5;
    field += .046 * wisps;
  }
  let thickness = max(0., field - threshold);
  let density = smoothstep(0., .15, thickness);
  let alpha = density * smoothstep(.015, .32, dir.y) * mix(.91, .99, rain);
  if (alpha < .005) { discard; }
  let offset = lightDir.xz - dir.xz * (lightDir.y + dot(dir, lightDir)) / (1. + dir.y);
  let upstream = weatherNoise(base + offset * .32, false);
  let shade = saturate(.52 + (coarse - .52 * upstream) * 3.8 - thickness * 1.65 + wisps * .16);
  let edge = 1. - smoothstep(.02, .18, thickness);
  let facing = saturate(dot(dir, lightDir));
  let forward = edge / (1. + 32. * (1. - facing));
  let rim = pow(facing, 6.) * (.18 + .82 * edge) + forward * (1. - rain * .7);
  var col = ambient * mix(.72, .39, rain) * (.85 - .38 * density)
    + key * strength * (.12 + .72 * shade + .24 * edge + .48 * rim);
  col += vec3f(.72, .84, 1.) * flash * (1. - .65 * density);
  return vec4f(mix(sky, col, smoothstep(.04, .37, dir.y)), alpha);
}`;

// Clear texels must keep their sky radiance when baking the environment.
export function weatherPanoramaNodes(material, u) {
  const cloud = TSL.wgslFn(canopy.replaceAll('discard;', 'return vec4f(0.);'), [TSL.wgslFn(noise)]);
  panoramaNodes(material, u, (dir, sky) => cloud(dir, sky, u.uCloudWindOffset,
    u.uCloudCover.mul(.45), u.uCloudDetail, u.uRainIntensity, u.uLightning, u.uCloudLightDir,
    u.uCloudFill, u.uCloudKey, u.uCloudStrength).toVar());
}

export function canopyNodes(material, u) {
  const { wgslFn, varying, positionGeometry } = TSL;
  const dir = varying(positionGeometry.normalize()).normalize();
  material.fragmentNode = wgslFn(canopy, [wgslFn(noise)])(dir, skyRadianceNode(dir), u.uCloudWindOffset,
    u.uCloudCover.mul(.45), u.uCloudDetail, u.uRainIntensity, u.uLightning, u.uCloudLightDir, u.uCloudFill, u.uCloudKey, u.uCloudStrength);
}

const mist = /* wgsl */ `
fn mist(uv: vec2f, d: vec3f, time: f32, rain: f32, wind: vec2f, gust: f32,
        color: vec3f, sun: vec3f, glow: vec3f) -> vec4f {
  let v = uv.y;
  let vFade = smoothstep(0., .24, v) * (1. - smoothstep(.66, 1., v));
  let rainFade = smoothstep(.06, .85, rain);
  if (rainFade * vFade <= .012 || length(d.xz) < .0001) { discard; }
  let tangent = normalize(vec2f(-d.z, d.x));
  let u = uv.x * 16. + v * dot(wind, tangent) * gust * .32;
  let s1 = weatherNoise(vec2f(u, v * .92 + time * 1.48), true);
  let s2 = weatherNoise(vec2f(u * 2. + 3.7, v * .58 + time * 2.38), true);
  let sheet = smoothstep(.18, .84, s1 * .62 + s2 * .38);
  let ground = smoothstep(0., .16, v) * (1. - smoothstep(.16, .44, v)) * .10;
  let alpha = rainFade * (vFade * (.07 + sheet * .22) + ground);
  if (alpha <= .005) { discard; }
  return vec4f(color + glow * (.32 * pow(max(dot(d, sun), 0.), 4.)), alpha);
}`;

export function mistNodes(material, u) {
  const { wgslFn, uv, varying, positionGeometry } = TSL;
  const dir = varying(positionGeometry.normalize()).normalize();
  material.fragmentNode = wgslFn(mist, [wgslFn(noise)])(uv(), dir, u.uTime, u.uRainIntensity,
    u.uWindDir, u.uRainGust, u.uMistColor, u.uSunDir, u.uSunGlowCol);
}

// Compute the whole streak once per vertex. Return clip coordinates, RGBA
// and the turbulence layer together so the fragment shader only shapes it.
const streak = /* wgsl */ `
fn streak(vertex: vec2f, offset: vec3f, seed: f32, eye: vec3f, projection: mat4x4f,
          center: vec3f, wind: vec2f, travel: vec2f, fall: f32, gust: f32,
          rain: f32, color: vec3f, sun: vec3f, glow: vec3f) -> mat4x4f {
  let box = vec3f(36., 22., 36.);
  let layer = fract(seed * 13.7);
  let speed = 1. + floor(layer * 8.) * .125;
  let displacement = vec3f(travel.x, -(fall * speed % box.y), travel.y);
  let wrapped = (fract((offset + displacement - center) / box + .5) - .5) * box;
  let edge = 1. - smoothstep(12.2, 17.8, max(abs(wrapped.x), abs(wrapped.z)));
  let vertical = 1. - smoothstep(6.8, 10.8, abs(wrapped.y));
  let fade = edge * vertical * smoothstep(0., .08, rain - seed + .02);
  let hidden = mat4x4f(vec4f(2., 2., 2., 1.), vec4f(0.), vec4f(0.), vec4f(0.));
  if (fade <= .005) { return hidden; }
  let world = center + wrapped;
  let dist = max(length(eye - world), .001);
  let toCam = (eye - world) / dist;
  let lateral = wind * gust + vec2f(-wind.y, wind.x) * ((layer - .5) * .55);
  let up = -normalize(vec3f(lateral.x, -18. * speed, lateral.y));
  let right = cross(up, toCam);
  let viewFade = smoothstep(.9, 2.6, dist) * smoothstep(.03, .22, dot(right, right));
  if (viewFade <= .005) { return hidden; }
  let width = mix(.62, 1.18, layer) * mix(.85, 1.12, rain);
  let pixelWidth = max(width, dist * .082);
  let aa = clamp(width / pixelWidth, .32, 1.);
  let len = (.62 + rain * .62) * (.78 + speed * .24);
  let wp = world + normalize(right) * vertex.x * pixelWidth + up * vertex.y * len;
  let glint = pow(max(dot(-toCam, sun), 0.), 4.) * (.58 + rain * .42);
  let shimmer = .85 + .15 * sin(fall * (.03569992 * floor(24. + layer * 24.)) + seed * 91.7);
  let alpha = fade * viewFade * aa * shimmer * (.26 + rain * .36 + glint * .16);
  let tint = color * mix(.88, 1.06, layer) + glow * glint;
  return mat4x4f(projection * vec4f(wp, 1.), vec4f(tint, alpha), vec4f(layer), vec4f(0.));
}`;

const drop = /* wgsl */ `
fn drop(uv: vec2f, tint: vec4f, layer: f32) -> vec4f {
  let x = abs(uv.x * 2. - 1.);
  let core = max(0., 1. - x * (1.15 + layer * .35));
  let tail = 1. - smoothstep(.10, 1., uv.y);
  let alpha = tint.a * core * core * smoothstep(0., .10, uv.y) * tail * tail;
  if (alpha <= .005) { discard; }
  let bead = (1. - smoothstep(0., .48, x)) * smoothstep(.03, .12, uv.y) * (1. - smoothstep(.12, .36, uv.y));
  let col = tint.rgb + vec3f(.24, .26, .30) * (bead * (.55 + .45 * layer));
  return vec4f(col, min(.78, alpha + bead * tint.a * .22));
}`;

export function rainNodes(material, u) {
  const { Fn, wgslFn, attribute, positionGeometry, cameraProjectionMatrix, cameraViewMatrix,
    cameraPosition, varyingProperty, uv } = TSL;
  const tint = varyingProperty('vec4'), layer = varyingProperty('float');
  material.vertexNode = Fn(() => {
    const data = wgslFn(streak)(positionGeometry.xy, attribute('aOffset', 'vec3'), attribute('aSeed', 'float'),
      cameraPosition, cameraProjectionMatrix.mul(cameraViewMatrix), u.uRainBoxCenter, u.uWindDir, u.uRainWindTravel,
      u.uRainFallBase, u.uRainGust, u.uRainIntensity, u.uRainColor, u.uSunDir, u.uSunGlowCol).toVar();
    tint.assign(data[1]);
    layer.assign(data[2].x);
    return data[0];
  })();
  material.fragmentNode = wgslFn(drop)(uv(), tint, layer);
}

// The horizontal ring and vertical crown both read the same birth and life
// attributes. Preserve the shared upload and reject expired quads in clip space.
function splashVertex(material, u, vertical) {
  const { Fn, attribute, cameraPosition, positionGeometry, cameraProjectionMatrix, cameraViewMatrix,
    varyingProperty, vec2, vec3, vec4, smoothstep } = TSL;
  const state = varyingProperty('vec4');
  material.vertexNode = Fn(() => {
    const drop = attribute('aSplash', 'vec4');
    const life = attribute('aSplashLife', 'float').max(.05);
    const age = u.uTime.sub(drop.w).div(life).div(vertical ? .72 : 1);
    const offset = cameraPosition.xz.sub(drop.xz);
    const d2 = offset.dot(offset);
    const visible = drop.y.greaterThanEqual(-500).and(age.greaterThanEqual(0)).and(age.lessThan(1))
      .and(u.uRainIntensity.greaterThan(.01)).and(d2.lessThanEqual(vertical ? 196 : 256));
    const p = drop.xz.mul(vec2(.1031, .1030)).fract();
    const seed = p.add(p.dot(p.add(33.33)));
    const rnd = seed.x.mul(seed.y).fract(), spin = seed.x.add(seed.y).mul(19.37).fract();
    let world, fade;
    if (vertical) {
      const fwd = d2.greaterThan(.000001).select(offset.div(d2.max(.000001).sqrt()), vec2(0, 1));
      const right = vec3(fwd.y, 0, fwd.x.negate());
      const local = right.mul(positionGeometry.x).add(vec3(0, positionGeometry.y, 0));
      world = drop.xyz.add(local.mul(rnd.mul(.56).add(.74))).sub(vec3(0, .015, 0));
      fade = smoothstep(6.5, 14, d2.sqrt()).oneMinus().mul(age.mul(age).mul(.85).oneMinus())
        .mul(u.uRainIntensity.mul(.38).add(.36));
    } else {
      world = drop.xyz.add(vec3(positionGeometry.x, 0, positionGeometry.z).mul(rnd.mul(.56).add(.72)));
      fade = smoothstep(9, 16, d2.sqrt()).oneMinus().mul(smoothstep(0, .045, age))
        .mul(age.mul(.88).oneMinus()).mul(u.uRainIntensity.mul(.40).add(.34));
    }
    state.assign(vec4(age, fade, rnd, spin));
    const clip = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(world, 1)));
    return visible.select(clip, vec4(2, 2, 2, 1));
  })();
  return state;
}

const rings = /* wgsl */ `
fn rings(local: vec2f, state: vec4f, color: vec3f) -> vec4f {
  let age = state.x;
  let r2 = dot(local, local);
  if (state.y <= .004 || r2 > 1.) { discard; }
  let r = sqrt(max(r2, 1e-8));
  let dir = local / r;
  let angle = state.w * 6.2831853;
  let rot = vec2f(cos(angle), sin(angle));
  let c = dot(dir, rot);
  let s = dir.y * rot.x - dir.x * rot.y;
  let c2 = c * c;
  let lobe5 = c * (16. * c2 * c2 - 20. * c2 + 5.);
  let lobe3 = s * (4. * s * s - 3.);
  let petal = .56 + .28 * lobe5 + .16 * lobe3;
  let core = max(0., 1. - r * (4.4 + age * 8.)) * (1. - smoothstep(0., .34, age));
  let t = min(age * 1.45, 1.);
  let radius = (.09 + t * .58) * (.64 + .42 * petal);
  let edge = max(0., 1. - abs(r - radius) * (10.5 + t * 6.));
  let fingers = smoothstep(mix(.18, .52, t), .92, petal + state.z * .12);
  let splatter = edge * edge * fingers * (1. - t * t) * smoothstep(0., .07, age) * 1.15;
  let w1 = max(0., 1. - abs(r - (.18 + age * .72)) * 7.2);
  let w2 = max(0., 1. - abs(r - max(0., age * .58 - .10)) * 8.5) * smoothstep(.16, .38, age) * .52;
  let mask = max(max(w1 * w1, w2 * w2) * .85, max(core * .95, splatter));
  let alpha = state.y * mask;
  if (alpha <= .005) { discard; }
  return vec4f(color + vec3f(.20, .22, .25) * (core + splatter * .55), min(.86, alpha));
}`;

export function splashNodes(material, u) {
  const state = splashVertex(material, u, false);
  const color = u.uRainColor.mul(1.12).add(u.uSunGlowCol.mul(.42));
  material.fragmentNode = TSL.wgslFn(rings)(TSL.positionGeometry.xz.div(.21), state, color);
}

const crown = /* wgsl */ `
fn crown(uv: vec2f, state: vec4f, color: vec3f) -> vec4f {
  if (state.y <= .005) { discard; }
  let x = (uv.x * 2. - 1.) * select(-1., 1., state.w > .5);
  let y = uv.y;
  let t = state.x;
  let cupPhase = min(t * 1.75, 1.);
  let cupH = .38 * sin(cupPhase * 3.14159265);
  let fan = .14 + y * 1.12 + t * .28;
  let wall = (1. - smoothstep(.05, .21, abs(abs(x) - fan)))
    * smoothstep(0., .10, y)
    * (1. - smoothstep(cupH * .65, max(cupH + .06, .12), y))
    * (1. - cupPhase * .82);
  let jetT = saturate((t - .08) * 1.65);
  let jetH = .56 * sin(jetT * 3.14159265);
  let jet = (1. - smoothstep(0., .16, abs(x)))
    * smoothstep(0., .12, y)
    * (1. - smoothstep(jetH * .72, max(jetH + .06, .13), y))
    * smoothstep(.08, .16, t) * (1. - jetT * .75) * .85;
  var droplets = 0.;
  if (t > .05) {
    let dt = t - .05;
    let g = 1.55 * dt * dt;
    let p = vec2f(x, y);
    droplets = max(dropDot(p, vec2f(.68 * dt, 1.92 * dt - g), .0022),
                   dropDot(p, vec2f(-.82 * dt, 1.58 * dt - g), .0020));
    droplets = max(droplets, dropDot(p, vec2f(.92 * dt, 1.28 * dt - g), .0017));
    droplets = max(droplets, dropDot(p, vec2f(-.46 * dt, 2.08 * dt - g), .0020));
    droplets *= smoothstep(.05, .12, t) * (1. - smoothstep(.72, 1., t));
  }
  let alpha = state.y * max(max(wall, jet), droplets * 1.25);
  if (alpha <= .005) { discard; }
  return vec4f(color + vec3f(.22, .24, .28) * droplets, min(.88, alpha));
}
fn dropDot(p: vec2f, center: vec2f, r2: f32) -> f32 {
  if (center.y <= .01) { return 0.; }
  let d = (p - center) * vec2f(.47, 1.);
  return 1. - smoothstep(r2 * .25, r2, dot(d, d));
}`;

export function crownNodes(material, u) {
  const state = splashVertex(material, u, true);
  const color = u.uRainColor.mul(1.15).add(u.uSunGlowCol.mul(.5));
  material.fragmentNode = TSL.wgslFn(crown)(TSL.uv(), state, color);
}
