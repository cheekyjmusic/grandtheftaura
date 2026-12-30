import { TSL } from '../gpu.js';
import { airUniforms } from '../renderDistance.js';
import { inView, instanceFrame, live, sample } from './shared.js';

// All deformations are in the original plant's frame. Reapply the instance
// matrix once to account for the slope, random orientation and growth scale.
export function meadow(m, type, wind, player, eye, density) {
  const { attribute, vec2, vec3, vec4, positionGeometry: p, cameraPosition, uv, smoothstep,
    normalViewGeometry, mix, sin, varying, vertexIndex } = TSL;
  const frame = instanceFrame(), origin = frame.element(3).xyz;
  const seed = attribute('aSeed', 'float');
  const flower = type === 'flower';
  const params = flower ? null : attribute('aMeadow','vec2');
  const tile = flower ? attribute('aFlowerType','float').round().clamp(0,3) : params.y;
  const u = uv();
  const lookup = vec2(u.x.mul(flower ? .23 : .48).add(tile.mul(flower ? .25 : .5)).add(.01), u.y);
  const rgba = sample(m, 'map', varying(lookup));
  const turf = vec3(.065,.105,.032);
  if (type === 'far') {
    const d = origin.sub(cameraPosition).length();
    const fade = smoothstep(seed.mul(7).add(12),32,d).mul(smoothstep(seed.mul(22).add(76),144,d).oneMinus());
    const lean = u.y.sub(.35).mul(seed.mul(.29).add(.22));
    const xz = vec2(u.x.sub(.5),lean).mul(fade.mul(3).min(1));
    m.positionNode = frame.mul(vec4(xz.x,p.y.mul(fade),xz.y,1)).xyz;
    const distance = varying(smoothstep(38,132,d));
    m.colorNode = vec4(mix(rgba.rgb.mul(vec3(.98,1.04,.89)),turf,distance.mul(.78)),
      rgba.a.mul(distance.mul(.72).oneMinus()));
    m.normalNode = normalViewGeometry;
    return;
  }

  const d = origin.sub(live(eye)).length();
  const far = flower ? smoothstep(18,42,d) : smoothstep(8,37,d);
  const edge = (flower ? smoothstep(28,44,d) : smoothstep(seed.mul(40).add(34),seed.mul(40).add(52),d)).oneMinus();
  const keep = flower ? live(density).mul(mix(1,.55,far)) : mix(1,live(density).mul(.32),far);
  let cull = seed.greaterThan(keep).or(edge.lessThanEqual(.01));
  // Density and the two extra blade rows shrink away instead of switching off.
  const grow = flower ? 1 : keep.sub(seed).div(.08).add(.15).clamp(0,1);
  const rows = flower ? 1 : vertexIndex.greaterThanEqual(8)
    .select(smoothstep(seed.mul(3).add(8),seed.mul(4).add(12),d).oneMinus(),1);
  const width = flower ? 1 : far.mul(.12).add(1);
  const height = flower ? edge : edge.mul(params.x).mul(grow).mul(rows);
  const bend = u.y.mul(u.y);
  const time = live(wind);
  const phase = origin.xz.dot(vec2(.14,.11)).sub(time.mul(1.35));
  const gust = sin(phase).mul(.65).add(sin(phase.mul(.43).add(origin.z.mul(.09))).mul(.35));
  const flutter = sin(origin.xz.dot(flower ? vec2(.8,0) : vec2(.72,-.58))
    .add(time.mul(flower ? 3.1 : 2.85)).add(seed.mul(6.28318))).mul(flower ? .22 : .20);
  const amount = gust.add(flutter).mul(flower ? .1 : .11).mul(bend).mul(far.mul(flower ? .5 : .55).oneMinus());
  const away = origin.sub(live(player));
  const r = away.xz.length().max(.28);
  const push = away.y.abs().lessThan(2.2).select(r.div(1.8).oneMinus().max(0).mul(flower ? .34 : .38).mul(bend),0);
  const offset = away.xz.mul(push.div(r)).add(vec2(1,.72).mul(amount));
  const bent = p.mul(vec3(width,height,width)).add(vec3(offset.x,push.mul(flower ? -.20 : -.18),offset.y));
  m.positionNode = frame.mul(vec4(cull.select(vec3(0),bent),1)).xyz;

  const up = u.y.mul(flower ? .18 : .22).add(flower ? .14 : .16);
  m.normalNode = varying(inView(mix(attribute('aGroundNorm','vec3'),vec3(0,1,0),up)).normalize()).normalize();
  if (flower) {
    m.colorNode = vec4(rgba.rgb.mul(mix(.62,1,smoothstep(0,.68,u.y))),rgba.a);
    m.setupSpecular = () => {
      TSL.specularColor.assign(vec3(0));
      TSL.specularColorBlended.assign(vec3(0));
      TSL.specularF90.assign(0);
    };
  } else {
    const root = mix(.84,1.12,smoothstep(0,.75,u.y));
    const tip = mix(vec3(.9,.94,.84),vec3(1.02,1,.82),smoothstep(.42,1,u.y));
    const fade = varying(far);
    m.colorNode = vec4(mix(rgba.rgb.mul(tip).mul(root).mul(1.35),turf,fade.mul(.20)),rgba.a.mul(fade.mul(.08).add(1)));
  }
}

export function seatedPosition() {
  const { Fn, attribute, instanceColor, positionLocal, vec3 } = TSL;
  return Fn(builder => {
    if (!builder.object.instanceColor || !builder.geometry.hasAttribute('rootSeat')) return positionLocal;
    // This draw packs root offsets into instanceColor. Replace the payload
    // with its real tint before Three multiplies it into the fragment colour.
    const packed = TSL.referenceAttribute('instanceColor','vec3');
    const seat = attribute('rootSeat','vec2');
    const pair = packed.element(TSL.uint(seat.x.mul(.5)).min(TSL.uint(2)));
    const bits = pair.lessThan(0).select(pair.negate().sub(1),pair);
    const code = seat.x.mod(2).greaterThan(.5).select(bits.div(4096).floor(),bits.mod(4096));
    instanceColor.assign(packed.z.lessThan(0).select(vec3(.065,.052,.045),vec3(1)));
    return positionLocal.add(instanceFrame().element(1).xyz.mul(seat.y).mul(code.sub(2048).div(128)));
  })();
}

export function roots(m) {
  const { materialColor, vec3 } = TSL;
  m.positionNode = m.castShadowPositionNode || seatedPosition();
  m.roughnessNode = materialColor.rgb.dot(vec3(.21,.72,.07)).mul(.48).oneMinus().clamp(.68,1);
}

function sunlight(m, sun) {
  const { diffuseColor, positionViewDirection, normalView, uniform, smoothstep, vec3, materialEmissive } = TSL;
  const dir = inView(live(airUniforms.uAirSun));
  const light = sun ? uniform(sun.color).mul(uniform(sun.intensity).onRenderUpdate(() => sun.intensity))
    : live(airUniforms.uAirGlow);
  const back = smoothstep(-.28,.92,normalView.dot(dir).negate());
  const through = positionViewDirection.dot(dir).negate().max(0).pow(5);
  const scatter = back.mul(.08).add(through.mul(.21).mul(back.mul(.64).add(.36)));
  m.emissiveNode = (m.emissiveNode || materialEmissive).add(diffuseColor.rgb.mul(light).mul(scatter).mul(vec3(1.12,1,.49)));
}

export function leaves(m, kind, clock, sun) {
  const { vec2, vec3, vec4, modelWorldMatrix, positionGeometry:p, uv, smoothstep, mix,
    varying, sin, cos, materialColor, materialReference, positionView, materialNormal, faceDirection } = TSL;
  const frame = instanceFrame(), time = live(clock);
  let phase = frame.element(3).xz.dot(vec2(.19,.12));
  let displacement, exposure;
  sunlight(m,sun);
  if (kind === 'fan') {
    phase = phase.add(time.mul(1.6)).add(p.x.mul(.9)).add(p.z);
    const flex = smoothstep(.5,2.4,p.sub(vec3(0,11,0)).length());
    displacement = vec3(sin(phase).mul(.084),sin(phase.mul(1.65)).mul(.058),cos(phase).mul(.04)).mul(flex);
  } else if (kind === 'shrub') {
    phase = phase.add(modelWorldMatrix.element(3).xz.dot(vec2(.19,.12)));
    const gust = sin(time.mul(.93).add(phase));
    const branch = p.dot(vec3(7,5,11));
    const flutter = sin(time.mul(3.1).add(phase).add(branch));
    const rake = sin(phase.mul(12.2).add(branch));
    displacement = vec3(.011,0,.017).mul(gust).add(vec3(.007,.005,-.011).mul(flutter))
      .add(vec3(.032,.014,-.035).mul(rake)).mul(uv().y.pow(2));
    exposure = uv().y.mul(.36).add(.22).add(p.y.add(.5).saturate().mul(.27))
      .add(smoothstep(.1,.5,p.z.abs()).mul(.25)).add(rake.mul(.08));
  } else {
    const outer = smoothstep(.64,1.8,p.xz.length());
    exposure = outer.mul(.33).add(.43).add(smoothstep(2,4.8,p.y).mul(.24));
    const sway = sin(time.mul(.93).add(phase)).mul(smoothstep(1.5,5,p.y));
    const flutter = sin(time.mul(2.45).add(phase).add(p.y.mul(1.8)).add(p.x)).mul(outer).mul(uv().y);
    displacement = vec3(.035,0,.018).mul(sway).add(vec3(.041,0,-.014).mul(flutter));
  }
  m.positionNode = frame.mul(vec4(p.add(displacement),1)).xyz;
  if (kind === 'fan') return;
  const tint = sin(phase.add(sin(phase.mul(.33)).mul(1.8))).mul(.5).add(.5);
  const gain = varying(mix(vec3(.84,.93,.91),vec3(1.18,1.04,.81),tint).mul(exposure));
  let rgb = materialColor.rgb;
  if (typeof kind === 'number') rgb = materialReference('color','color').mul(sample(m,'map',uv()).rgb.dot(vec3(.6,1.8,.2)));
  rgb = rgb.mul(gain);
  if (kind === 'snow') rgb = mix(rgb,vec3(.84,.89,.94),smoothstep(.38,.73,uv().y));
  m.colorNode = vec4(rgb,materialColor.a.mul(smoothstep(14,54,positionView.z.negate()).mul(.58).add(1)));
  m.normalNode = materialNormal.mul(faceDirection);
}

export function bark(m, depth) {
  const { materialColor, materialRoughness, vec3, mix, smoothstep } = TSL;
  const h = materialColor.rgb.dot(vec3(.299,.587,.114));
  const gain = live(depth);
  m.colorNode = materialColor.rgb.mul(mix(1,mix(.55,1.16,smoothstep(.04,.55,h)),gain));
  m.roughnessNode = materialRoughness.add(h.negate().add(.45).mul(.32).mul(gain)).clamp(.35,1);
}

export function frond(m) {
  m.normalNode = TSL.mix(TSL.normalViewGeometry,inView(TSL.vec3(0,1,0)),.72).normalize();
}

export function canopy(m, pine, snow, clock, sun) {
  const { vec2, vec3, vec4, uv, varying, positionGeometry:p, modelWorldMatrix, normalGeometry,
    mix, smoothstep, sin, cos, materialReference, frontFacing, positionView, normalWorldGeometry } = TSL;
  const frame = instanceFrame(), world = modelWorldMatrix.mul(frame);
  const origin = world.element(3).xyz;
  const wp = world.mul(vec4(p,1)).xyz;
  const seed = origin.length().lessThan(.001).select(wp.mul(.15).floor().mul(6.66),origin);
  const random = (offset) => {
    const v = seed.add(offset).mul(.1031).fract();
    const q = v.add(v.dot(v.zyx.add(31.32)));
    return q.x.add(q.y).mul(q.z).fract();
  };
  const angle = random(0).mul(6.2831853);
  const hash = seed.add(17.3).mul(vec3(.1031,.103,.0973)).fract();
  const q = hash.add(hash.dot(hash.yxz.add(33.33)));
  const offset = q.xx.add(q.yz).mul(q.zy).fract().mul(4);
  const u = uv();
  const coords = varying((pine ? u.mul(vec2(5,2)) : TSL.rotateUV(u,angle).mul(mix(1.6,2.6,random(41.7)))).add(offset));
  const tint = varying(mix(vec3(.84,.99,.94),vec3(1.06,1.02,.86),random(73.1))
    .mul(mix(.86,1.08,random(19.8))).add(wp.dot(vec3(1.4,1.9,1.2)).sin().mul(.05)));
  const time = live(clock);
  const wind = time.mul(.65).add(wp.xz.dot(vec2(.08,.07))).sin().mul(.325).add(.675)
    .mul(pine ? mix(1,.25,u.y) : 1);
  const flutter = p.dot(vec3(5.1,6.3,4.7)).add(u.x.add(u.y).mul(8));
  const sway = vec3(sin(time.mul(1.05).add(wp.x.mul(.22)).add(angle)).mul(.014),0,
    cos(time.mul(.9).add(wp.z.mul(.22)).add(angle.mul(1.3))).mul(.012));
  const fluttering = vec3(sin(time.mul(3.1).add(flutter)).mul(.004),
    sin(time.mul(3.6).add(flutter.mul(1.19))).mul(.003),cos(time.mul(3.4).add(flutter.mul(.87))).mul(.004));
  let bent = p.add(sway.add(fluttering).mul(wind));
  const a = u.x.mul(6.2831853);
  const harmonic = (n, phase) => sin(a.mul(n).add(phase)).mul(.5).add(.5);
  const w1 = harmonic(5,.4), w2 = harmonic(8,2.1), w3 = harmonic(13,-1.3);
  if (pine) {
    const lobe = mix(w1,w2,.38);
    const n = normalGeometry.xz;
    const rim = smoothstep(0,.68,u.y).oneMinus().mul(normalGeometry.y.greaterThan(-.45).and(n.length().greaterThan(.14)).select(1,0));
    const flare = n.div(n.length().max(.14)).mul(lobe.mul(.12).sub(.03));
    bent = bent.add(vec3(flare.x,lobe.mul(-.1),flare.y).mul(rim));
  }
  m.positionNode = frame.mul(vec4(bent,1)).xyz;
  const n = normalWorldGeometry;
  const crown = n.y.mul(.5).add(.5).saturate();
  const near = smoothstep(24,80,positionView.length()).oneMinus();
  const base = materialReference('color','color');
  const tex = sample(m,'map',coords);
  const luma = vec3(.2126,.7152,.0722);
  const dark = smoothstep(pine ? .05 : .06,pine ? .25 : .24,tex.rgb.dot(luma).max(0).sqrt()).oneMinus();
  const holes = sample(m,'map',coords.mul(pine ? 2.1 : 1.85).add(vec2(.37,.59)));
  const gap = smoothstep(pine ? .05 : .06,pine ? .28 : .24,holes.rgb.dot(luma).max(0).sqrt()).oneMinus();
  let shade = mix(.78,1.08,crown).mul(frontFacing.select(1,.7));
  let pin = dark.mul(near), pinScale = .54;
  if (pine) {
    const ridge = mix(w1,w2,.42).max(.0001).pow(.72);
    const sub = cos(a.mul(23).add(.8)).mul(.5).add(.5);
    const branch = mix(w3,sub,.35);
    const fringe = mix(sub,harmonic(37,-2.4),.45);
    let cut = ridge.oneMinus().mul(.38);
    if (snow) {
      cut = cut.add(w3.oneMinus().mul(.14)).add(.24);
    } else {
      cut = cut.add(branch.oneMinus().mul(.16)).add(fringe.oneMinus().mul(.08).mul(near));
      const stripe = mix(.68,1.14,smoothstep(.15,.9,mix(ridge,branch,.28)));
      const tip = mix(1.08,.62,smoothstep(.12,.85,u.y));
      const notch = mix(.84,1,smoothstep(cut,cut.add(.14),u.y));
      shade = mix(vec3(.82,.96,1.02),vec3(1.04,1.03,.90),ridge).mul(stripe).mul(tip).mul(notch)
        .mul(mix(.76,1.08,crown)).mul(frontFacing.select(1,.62));
      cut = cut.add(smoothstep(.1,.55,tex.rgb.dot(luma).max(0).sqrt()).oneMinus().mul(.14).mul(smoothstep(0,.62,u.y).oneMinus()));
      pin = pin.mul(mix(.22,.58,smoothstep(.1,.52,u.y.oneMinus())));
      pinScale = 1;
    }
    m.maskNode = n.y.greaterThanEqual(-.45).and(u.y.greaterThanEqual(cut));
  }
  if (snow) {
    const variation = varying(sin(wp.xz.dot(vec2(3.1,2.7))).mul(.10).add(.9));
    m.colorNode = base.mul(vec3(.92,.95,.99)).mul(variation).mul(mix(.76,1.06,crown));
  } else {
    const alpha = pin.greaterThan(.08).select(tex.a.mul(pin.mul(gap).mul(pinScale).oneMinus()),
      tex.a.div(pine ? mix(.55,.95,near) : mix(.7,1,near)));
    const rgb = base.mul(tex.rgb).mul(tint).mul(shade);
    m.colorNode = vec4(rgb,alpha);
    const transmission = pine ? dark.mul(frontFacing.select(1,.45)) : dark;
    m.emissiveNode = rgb.mul(vec3(.68,.94,.48)).mul(transmission.mul(.06).add(.02));
  }
  m.normalNode = inView(mix(n,vec3(0,1,0),frontFacing.select(.2,.4))).normalize();
  sunlight(m,sun);
}

// Distant tufts are solid triangles: no texture to erode at range.
export function horizonTufts(m) {
  const { attribute, vec4, positionGeometry: p, cameraPosition, smoothstep, normalViewGeometry } = TSL;
  const frame = instanceFrame(), seed = attribute('aSeed', 'float');
  const d = frame.element(3).xyz.sub(cameraPosition).length();
  const fade = smoothstep(seed.mul(40).add(75), seed.mul(40).add(125), d)
    .mul(smoothstep(seed.mul(60).add(480), 580, d).oneMinus());
  m.positionNode = frame.mul(vec4(p.mul(fade), 1)).xyz;
  m.normalNode = normalViewGeometry;
}
