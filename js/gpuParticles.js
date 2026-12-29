import { TSL } from './gpu.js';

// The three result columns are the local center, quad extent and RGBA tint.
// Only the vertex stage runs the simulation. All quads use the same radial
// fragment mask, including the interleaved CPU burst pool.
const plume = /* wgsl */ `
fn plume(id: f32, clockTime: f32, exhaust: bool, power: f32, blue: f32, jetColor: vec3f) -> mat4x4f {
  let seed = fract(id * .618034);
  let phase = id * 2.4;
  let radial = vec2f(cos(phase), sin(phase));
  var center: vec3f;
  var extent: vec2f;
  var tint: vec4f;
  if (exhaust) {
    let age = fract(clockTime * (3.8 + seed) + id / 36.);
    center = vec3f(radial * (.12 + .09 * seed) * (1. - age), -age * power * 3.7);
    extent = vec2f((.66 - .42 * age) * (.75 + .25 * power));
    let hot = mix(vec3f(3., .49, .05), vec3f(.08, .65, 3.), blue);
    tint = vec4f(mix(vec3f(3.2, 2.5, 1.8), hot, smoothstep(0., .45, age)), (1. - age) * .46);
    if (dot(jetColor, jetColor) > 0.) {
      tint = vec4f(jetColor + vec3f(.14 * (1. - smoothstep(0., .22, age))), (1. - age) * .18);
    }
  } else {
    let smoke = id < 14.;
    var age = fract(clockTime * select(1.55 + seed, .43, smoke) + seed);
    var offset = radial * (.08 + .23 * seed);
    if (id >= 50.) {
      age = fract(clockTime * (.72 + seed * .5) + seed);
      offset += age * vec2f(.25 + .16 * sin(phase + age * 7.), -.14);
      center = vec3f(offset.x, .28 + age * (1.1 + seed), offset.y);
      extent = vec2f(.026, .068) * (1. - .65 * age);
      tint = vec4f(4., .88, .065, 1. - age);
    } else if (smoke) {
      offset += vec2f(.42, -.25) * age + sin(phase + age * 5.) * age * .19;
      center = vec3f(offset.x, .4 + age * 1.95, offset.y);
      extent = vec2f(.35 + age * .95);
      tint = vec4f(.115, .105, .095, .2 * sin(age * 3.14159));
    } else {
      let curl = sin(clockTime * 9. - age * 5. + floor(seed * 3.));
      offset *= 1. - .68 * age;
      offset += age * vec2f(.13 + .11 * curl, -.08 + .06 * sin(phase + age * 8.));
      center = vec3f(offset.x, age * (.52 + seed * .58 + .09 * curl), offset.y);
      extent = vec2f(.31 * (1. - .82 * age), .51 * (1. - .54 * age));
      let heat = mix(vec3f(4.2, 2.6, .72), vec3f(3., .48, .018), smoothstep(0., .48, age));
      tint = vec4f(mix(heat, vec3f(.92, .035, .004), smoothstep(.4, 1., age)), (1. - age * age) * .74);
    }
  }
  return mat4x4f(vec4f(center, 1.), vec4f(extent, 0., 0.), tint, vec4f(0.));
}`;

export function particleNodes(material, u, jet) {
  const { Fn, wgslFn, attribute, varyingProperty, instanceIndex, cameraProjectionMatrix, modelViewMatrix,
    positionGeometry, modelWorldMatrix, vec2, vec4, uv, smoothstep } = TSL;
  const tint = varyingProperty('vec4');
  const softness = varyingProperty('float');
  material.vertexNode = Fn(() => {
    let center, extent;
    if (u.clockTime) {
      const particle = wgslFn(plume)(instanceIndex.toFloat(), u.clockTime, TSL.bool(jet), u.power, u.blue, u.jetColor).toVar();
      center = particle[0];
      extent = particle[1].xy;
      tint.assign(particle[2]);
      softness.assign(0);
    } else {
      const data = attribute('locationSize', 'vec4');
      const shape = attribute('shape', 'vec2');
      center = vec4(data.xyz, 1);
      extent = vec2(1, shape.x).mul(data.w);
      tint.assign(attribute('colorAlpha', 'vec4'));
      softness.assign(shape.y);
    }
    const p = modelViewMatrix.mul(center);
    const offset = positionGeometry.xy.mul(extent).mul(modelWorldMatrix[0].xyz.length());
    return cameraProjectionMatrix.mul(vec4(p.xy.add(offset), p.zw));
  })();
  const coord = uv().mul(2).sub(1);
  const mask = smoothstep(softness, 1, coord.dot(coord)).oneMinus();
  material.fragmentNode = vec4(tint.rgb, tint.a.mul(mask));
}
