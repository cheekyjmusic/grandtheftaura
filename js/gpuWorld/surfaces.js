import { ANCHORS } from '../worldPlan.js';
import { TSL } from '../gpu.js';
import { faceCoordinates, inView, instanceFrame, live, sample } from './shared.js';

// Derive the tangent basis from the projected UVs. Merged buildings often
// have no UV attribute, and a unit box's UVs do not follow a sloped wall.
function projectedBasis(m, coord) {
  const { positionView, normalViewGeometry, mat3, faceDirection } = TSL;
  const n = m.flatShading ? normalViewGeometry : normalViewGeometry.mul(faceDirection);
  const dx = positionView.dFdy().cross(n);
  const dy = n.cross(positionView.dFdx());
  const du = coord.dFdx(), dv = coord.dFdy();
  const t = dx.mul(du.x).add(dy.mul(dv.x));
  const b = dx.mul(du.y).add(dy.mul(dv.y));
  const scale = t.dot(t).max(b.dot(b)).max(1e-20).inverseSqrt();
  return mat3(t.mul(scale), b.mul(scale), n);
}

// World and object projections share one coordinate for all texture layers.
// Carry it through to the packed relief pass even when no albedo is present.
export function project(m, coords) {
  const { materialReference, vec3, bumpMap } = TSL;
  m._projectedUV = coords;
  if (m.map) m.colorNode = sample(m, 'map', coords).mul(materialReference('color','color'));
  if (m.roughnessMap) m.roughnessNode = sample(m, 'roughnessMap', coords).g.mul(materialReference('roughness','float'));
  if (m.normalMap) {
    m._normalSample = sample(m,'normalMap',coords);
    const n = m._normalSample.rgb.mul(2).sub(1);
    const scale = materialReference('normalScale','vec2');
    m.normalNode = projectedBasis(m,coords).mul(vec3(n.xy.mul(scale),n.z)).normalize();
  } else if (m.bumpMap) {
    m.normalNode = bumpMap(sample(m,'bumpMap',coords).r,materialReference('bumpScale','float'));
  }
}

export function plank(m) {
  const { modelWorldMatrix, positionWorld, normalGeometry, vec2, vec3, varying } = TSL;
  const frame = modelWorldMatrix.mul(instanceFrame());
  const axis = i => frame.element(i).xyz.normalize().dot(positionWorld);
  const p = vec3(axis(0),axis(1),axis(2));
  const n = normalGeometry.abs();
  const coords = n.y.greaterThan(n.x.max(n.z)).select(vec2(p.x.add(p.y.mul(.71)),p.z.negate()),faceCoordinates(p,n));
  project(m,varying(coords.div(vec2(3.2,2.1))));
}

export function finish(m) {
  if (!m.normalMap?.userData.surfaceNormal || m._finishApplied) return;
  m._finishApplied = true;
  const { materialReference, positionWorld, normalWorldGeometry, positionGeometry, normalGeometry,
    materialColor, materialRoughness, vec4, vec3, uv, normalMap, uniform } = TSL;
  const settings = materialReference('userData.gpuFinish','vec4');
  let coord = m._projectedUV;
  if (!coord && m.userData.gpuFinish.x) {
    const local = m.userData.localFinish;
    coord = faceCoordinates(local ? positionGeometry : positionWorld, local ? normalGeometry : normalWorldGeometry).mul(settings.x);
    project(m,coord);
  }
  if (!coord) {
    coord = m.map ? uniform(m.map.matrix).onObjectUpdate(({material}) => {
      if (material.map.matrixAutoUpdate) material.map.updateMatrix();
      return material.map.matrix;
    }).mul(vec3(uv(),1)).xy : uv();
  }
  const n = m._normalSample || sample(m, 'normalMap',coord);
  const h = n.a.sub(settings.w);
  const base = vec4(m.colorNode || materialColor);
  m.colorNode = vec4(base.rgb.mul(h.mul(settings.y).add(1).max(.25)),base.a);
  m.roughnessNode = (m.roughnessNode || materialRoughness).sub(h.mul(settings.z)).clamp(.07,1);
  m.normalNode ??= normalMap(n.rgb,materialReference('normalScale','vec2'));
}

export function pavement(m, stripe, wearMap) {
  const { vec2, vec3, materialReference, materialRoughness, materialNormal, positionWorld,
    smoothstep, texture, positionView } = TSL;
  const p = positionWorld.xz;
  project(m,p.div(stripe ? vec2(2.4,1.8) : vec2(6,4.5)));
  if (stripe) {
    const grit = sample(m, 'map', m._projectedUV).g;
    m.maskNode = grit.greaterThanEqual(.09);
    m.colorNode = materialReference('color','color').mul(smoothstep(.12,.53,grit).mul(.52).add(.48));
    return;
  }
  const wear = texture(wearMap,vec2(p.dot(vec2(.93,-.37)),p.dot(vec2(.37,.93))).div(14.7));
  const fade = smoothstep(12,58,positionView.length()).oneMinus();
  const crack = wear.r.mul(fade);
  const shade = wear.a.sub(.5);
  m.colorNode = m.colorNode.mul(crack.mul(-.67).add(1).add(shade.mul(.48)));
  m.roughnessNode = materialRoughness.add(crack.mul(.12)).sub(shade.mul(.22)).clamp(.35,1);
  if (m.bumpMap || m.normalMap) {
    const g = wear.gb.mul(2).sub(1);
    const slope = vec2(g.dot(vec2(.93,.37)),g.dot(vec2(-.37,.93)));
    const gradient = projectedBasis(m,m._projectedUV).mul(vec3(slope,0)).mul(fade).mul(.65);
    m.normalNode = (m.normalNode || materialNormal).add(gradient).normalize();
  }
}

export function drains(m, weather) {
  const { uv, vec3, smoothstep, step, mix, sin } = TSL;
  const p = uv().sub(.5).abs();
  const grate = step(p.y,.23);
  const rim = step(.42,p.x).add(step(.215,p.y)).saturate();
  const bar = smoothstep(.27,.36,uv().y.mul(38).fract().sub(.5).abs());
  const iron = bar.max(rim);
  const base = mix(vec3(.095),vec3(iron.mul(.063).add(.008)),grate);
  const phase = p.y.mul(64).add(live(weather.uTime).mul(5)).add(sin(p.x.mul(37)));
  const glint = sin(phase).mul(.5).add(.5).pow(5);
  const flow = smoothstep(.32,.5,p.x).oneMinus().mul(grate.mul(iron).oneMinus());
  m.colorNode = mix(base,vec3(.036,.069,.089).add(glint.mul(.17)),live(weather.uRainIntensity).mul(flow));
}

export function stone(m, fracture) {
  const { normalWorldGeometry:n, positionWorld, normalViewGeometry, materialReference,
    vec3, vec4, mix, smoothstep, texture, materialRoughness } = TSL;
  const p = positionWorld.mul(.235);
  const w = n.abs().pow(4).sub(.022).max(0);
  const blend = w.div(w.x.add(w.y).add(w.z).max(.001));
  const grain = (coord) => m.map ? sample(m,'map',coord).rgb : vec3(0);
  const color = grain(p.zy).mul(blend.x).add(grain(p.xz).mul(blend.y)).add(grain(p.xy).mul(blend.z));
  const t = coord => texture(fracture,coord);
  const x = t(p.zy), y = t(p.xz), z = t(p.xy);
  const gradients = vec4(0,x.g.mul(2).sub(1),x.r.mul(2).sub(1),x.b).mul(blend.x)
    .add(vec4(y.r.mul(2).sub(1),0,y.g.mul(2).sub(1),y.b).mul(blend.y))
    .add(vec4(z.rg.mul(2).sub(1),0,z.b).mul(blend.z));
  const h = gradients.a.saturate();
  const cavity = mix(.21,1,smoothstep(.055,.49,h));
  m.colorNode = materialReference('color','color').mul(color.mul(3.1).add(.63)).mul(h.mul(.76).add(.61)).mul(cavity);
  m.roughnessNode = materialRoughness.add(h.negate().add(.47).mul(.56)).clamp(.57,.98);
  const slope = gradients.xyz.sub(n.mul(n.dot(gradients.xyz)));
  m.normalNode = normalViewGeometry.sub(inView(slope).mul(.87)).normalize();
}

export function microdepth(m, depth) {
  if (!m.map) return;
  const { materialColor, positionView, smoothstep, mix, vec3, bumpMap, materialReference } = TSL;
  const fade = smoothstep(8,50,positionView.length()).oneMinus();
  const luma = vec3(.299,.587,.114);
  const h = materialReference('map','texture').rgb.dot(luma);
  m.colorNode = materialColor.rgb.mul(mix(1,mix(.8,1.07,h),fade.mul(.8)));
  m.normalNode = bumpMap(h,fade.mul(depth*.075));
}

export function pavers(m) {
  const { bumpMap, materialReference, materialNormal } = TSL;
  if (m.bumpMap && m.normalMap) m.normalNode = bumpMap(materialReference('bumpMap','texture').r,
    materialReference('bumpScale','float'),materialNormal);
}

export function brick(m, scale, bump, grime, baseY, tint, weather) {
  const { normalWorldGeometry:n, positionWorld:p, vec2, vec3, faceDirection, normalViewGeometry,
    smoothstep, step, sin, cos, mix } = TSL;
  const top = n.y.abs().greaterThan(.7), end = n.x.abs().greaterThanEqual(n.z.abs());
  const coord = top.select(p.xz,end.select(p.zy,p.xy)).mul(scale);
  project(m,coord);
  const height = p.y.sub(baseY).max(0);
  const damp = mix(1-grime*.44,1,smoothstep(0,4.6,height));
  const stain = sin(p.xz.dot(vec2(1.37,1.13))).mul(cos(p.xz.dot(vec2(.52,-.61)).add(height.mul(.18)))).mul(.13).add(.87);
  const eave = (h,w) => height.sub(h).mul(w).pow2().negate().exp();
  const under = eave(12,.72).add(eave(22.8,.6)).add(eave(35.6,.65)).mul(grime*.22).oneMinus();
  const mask = (x0,x1,z0,z1) => step(x0,p.x).mul(step(p.x,x1)).mul(step(z0,p.z)).mul(step(p.z,z1));
  const b = live(weather.uIndoorBounds);
  const indoor = mask(b.x,b.y,b.z,b.w).mul(live(weather.uIndoors));
  const snow = mask(ANCHORS.frost.x0,ANCHORS.frost.x1,ANCHORS.frost.z0,ANCHORS.frost.z1).mul(indoor.oneMinus()).mul(smoothstep(.35,.82,n.y)).mul(live(weather.uSnowAccumulation));
  m.colorNode = mix(m.colorNode.rgb.mul(vec3(tint.r,tint.g,tint.b)).mul(damp).mul(stain).mul(under),vec3(.88,.93,.98),snow);
  if (m.bumpMap) {
    const h = (x,y) => sample(m,'bumpMap',coord.add(vec2(x,y))).r;
    const center = h(0,0);
    const t = top.or(end.not()).select(vec3(1,0,0),vec3(0,0,1));
    const bitangent = top.select(vec3(0,0,1),vec3(0,1,0));
    const slope = t.mul(h(.004,0).sub(center)).add(bitangent.mul(h(0,.004).sub(center)));
    m.normalNode = normalViewGeometry.sub(inView(slope).mul(bump).mul(faceDirection)).normalize();
  }
}
