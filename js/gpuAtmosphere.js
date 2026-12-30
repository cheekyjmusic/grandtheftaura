import * as THREE from 'three';
import { GPU, TSL } from './gpu.js';
import { airUniforms } from './renderDistance.js';

// Keep the existing time, weather and animation controllers in charge of
// their uniform values. The node graph is built once, never per frame.
const bindings = new WeakMap();
const skySources = new Set(Object.values(airUniforms));
function binding(source) {
  if (!bindings.has(source)) {
    const node = TSL.uniform(source.value).onRenderUpdate(() => source.value);
    if (skySources.has(source)) node.setGroup(TSL.renderGroup);
    bindings.set(source, node);
  }
  return bindings.get(source);
}

export function effectMaterial(build, params, variant) {
  if (!GPU) return new THREE.ShaderMaterial(params);
  const { uniforms, vertexShader, fragmentShader, ...settings } = params;
  const material = new GPU.MeshBasicNodeMaterial({ ...settings, fog: false });
  material.uniforms = uniforms;
  const inputs = {};
  for (const key in uniforms) inputs[key] = binding(uniforms[key]);
  build(material, inputs, variant);
  return material;
}

// The dome, terrain haze and reflections share the same linear sky radiance.
export function skyRadianceNode(ray) {
  const { Fn, If, mix, smoothstep } = TSL;
  return Fn(() => {
    const color = binding(airUniforms.uAirColor);
    const sky = color.toVar();
    const facing = ray.dot(binding(airUniforms.uAirSun)).saturate().toVar();
    // During a flyover most terrain rays see only the horizon color and
    // forward scattering. Skip the upper-sky gradient for those fragments.
    If(ray.y.greaterThan(0), () => {
      const h = ray.y;
      const blue = mix(binding(airUniforms.uAirHorizon), binding(airUniforms.uAirTop), h.sqrt());
      // Concentrate the warm aerosol layer toward the sun.
      const haze = binding(airUniforms.uAirHaze).sub(color)
        .mul(smoothstep(0, .12, h)).mul(smoothstep(.12, .46, h).oneMinus()).mul(facing.mul(.36).add(.11));
      sky.assign(mix(color, blue, smoothstep(0, .38, h)).add(haze));
    });
    const square = facing.mul(facing);
    const lobe = square.mul(square);
    const aureole = facing.oneMinus().mul(64).add(1).reciprocal();
    const glow = binding(airUniforms.uAirGlow).mul(lobe.mul(lobe.mul(.22).add(.10).add(aureole.mul(.59))));
    return sky.add(glow);
  })();
}

// WebGPU clip depth is [0, w], compared with [-w, w] in WebGL.
function farVertex(depthOffset) {
  const { cameraProjectionMatrix, modelViewMatrix, positionGeometry, vec4 } = TSL;
  const p = cameraProjectionMatrix.mul(modelViewMatrix.mul(vec4(positionGeometry, 1)));
  return vec4(p.xy, p.w.mul(1 - depthOffset), p.w);
}

export function skyDomeNodes(material) {
  const { screenCoordinate, positionGeometry, vec2, vec4 } = TSL;
  material.vertexNode = farVertex(.000002);
  const noise = screenCoordinate.xy.dot(vec2(.06711, .005837)).fract().mul(52.982).fract();
  material.fragmentNode = vec4(skyRadianceNode(positionGeometry.normalize()).add(noise.sub(.5).div(255)), 1);
}

export function sunMaterial(params) {
  const settings = { ...params, transparent: true };
  if (!GPU) return new THREE.MeshBasicMaterial(settings);
  const material = new GPU.MeshBasicNodeMaterial(settings);
  material.vertexNode = farVertex(.000004);
  return material;
}

export function hdriDomeNodes(material, panorama, sun) {
  const { Fn, If, texture, equirectUV, positionGeometry, vec3, vec4 } = TSL;
  material.fragmentNode = Fn(() => {
    const ray = positionGeometry.normalize();
    const radiance = vec3().toVar();
    // The lower hemisphere in the PMREM is ground bounce. In flight
    // the visible dome must meet the same air color as distant terrain.
    If(ray.y.lessThan(0), () => {
      radiance.assign(skyRadianceNode(ray));
    }).Else(() => {
      radiance.assign(texture(panorama, equirectUV(ray)).level(0).rgb);
    });
    return vec4(radiance, 1);
  })();
  material.needsUpdate = true;
  if (sun) {
    // Reuse the canopy bake. Only fragments of the small disc need the
    // extra lookup, even during a flyover or a reflected camera pass.
    const dir = TSL.positionWorld.sub(TSL.cameraPosition).normalize();
    const transmittance = texture(panorama, equirectUV(dir)).level(0).a;
    sun.opacityNode = TSL.materialOpacity.mul(transmittance).mul(TSL.smoothstep(-.002, .003, dir.y));
    sun.needsUpdate = true;
  }
}

export function panoramaNodes(material, u, cloudLayer = null) {
  const { equirectDirection, mix, positionGeometry, smoothstep, uv, vec4 } = TSL;
  material.vertexNode = vec4(positionGeometry.xy, 0, 1);
  // PMREM samples the top of the sky at texture coordinate y=1.
  const ray = equirectDirection(uv().flipY());
  const sun = u.uAirGlow.mul(ray.dot(u.uAirSun).saturate().pow(480).mul(1.45)).mul(smoothstep(0, .06, ray.y));
  const sky = skyRadianceNode(ray);
  let radiance = sky.add(sun);
  let transmittance = 1;
  if (typeof cloudLayer === 'function') {
    const cloud = cloudLayer(ray, sky);
    radiance = mix(radiance, cloud.rgb, cloud.a);
    transmittance = cloud.a.oneMinus();
  }
  material.fragmentNode = vec4(mix(radiance, u.ground, smoothstep(0, .42, ray.y.negate())), transmittance);
}

export function haloNodes(material, u) {
  const { referenceAttribute, modelViewMatrix, cameraProjectionMatrix, positionGeometry, varying,
    smoothstep, vec2, vec3, vec4 } = TSL;
  const matrix = referenceAttribute('instanceMatrix', 'mat4');
  const p = modelViewMatrix.mul(vec4(matrix[3].xyz.add(vec3(0, 4.16, .07)), 1));
  const fade = varying(smoothstep(45, 145, p.z.negate()).oneMinus());
  const offset = positionGeometry.xy.mul(vec2(2.7, 2.3)).mul(TSL.step(.1, matrix[0].x)).mul(TSL.step(.001, fade));
  material.vertexNode = cameraProjectionMatrix.mul(vec4(p.xy.add(offset), p.zw));
  const spot = positionGeometry.xy.mul(2);
  const r2 = spot.dot(spot);
  const glow = r2.mul(-5).exp().sub(.007).max(0).mul(.065).add(r2.mul(-85).exp().mul(.65));
  material.fragmentNode = vec4(1, .76, .48, glow.mul(u.brightness).mul(fade));
}

// WebGPU point primitives are one pixel wide. Instanced quads preserve both
// perspective attenuation for dust/snow and the starfield's fixed pixel sizes.
export function pointCloud(geometry, params) {
  if (!GPU) return new THREE.Points(geometry, new THREE.PointsMaterial(params));
  const material = new GPU.PointsNodeMaterial(params);
  const source = geometry.attributes.position;
  const positions = new GPU.InstancedBufferAttribute(source.array, 3).setUsage(source.usage);
  material.positionNode = TSL.instancedBufferAttribute(positions);
  const points = new GPU.Sprite(material);
  points.count = positions.count;
  points.pointPositions = positions;
  return points;
}

export function starField(geometry, params) {
  if (!GPU) return new THREE.Points(geometry, new THREE.ShaderMaterial(params));
  const points = pointCloud(geometry, { transparent: true, depthWrite: false, fog: false, sizeAttenuation: false });
  const { instancedBufferAttribute, screenDPR, smoothstep, uv, varying, vec4 } = TSL;
  const { material } = points;
  material.uniforms = params.uniforms;
  const scalar = key => instancedBufferAttribute(new GPU.InstancedBufferAttribute(geometry.attributes[key].array, 1));
  material.sizeNode = scalar('aSize').div(screenDPR);
  const elevation = varying(material.positionNode.normalize().y);
  const twinkle = varying(binding(params.uniforms.uTime).mul(2.4).add(scalar('aPhase')).sin().mul(.35).add(.65));
  const core = smoothstep(.05, .5, uv().sub(.5).length()).oneMinus();
  const alpha = core.mul(twinkle).mul(smoothstep(0, .18, elevation)).mul(binding(params.uniforms.uStarAlpha));
  material.fragmentNode = vec4(.92, .96, 1, alpha);
  return points;
}
