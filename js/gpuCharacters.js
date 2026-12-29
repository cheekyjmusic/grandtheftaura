import { TSL } from './gpu.js';

// Apply after Three's direct and ambient lighting, before clearcoat and fog.
function lightResponse(m, adjust) {
  const setup = m.setupLightingModel;
  m.setupLightingModel = function(builder) {
    const model = setup.call(this, builder);
    const base = model.indirect;
    model.indirect = function(b) {
      base.call(this, b);
      adjust(b.context.reflectedLight);
    };
    return model;
  };
}

export function characterSurface(m, tag, ink) {
  const { vec3, vec4, mix, smoothstep, normalView, positionViewDirection, diffuseColor,
    positionView, positionGeometry: p, materialReference, materialRoughness, uv } = TSL;
  const facing = normalView.dot(positionViewDirection).clamp();
  if (tag === 'charClothV2') {
    lightResponse(m, light => {
      light.directSpecular.mulAssign(.24);
      light.indirectSpecular.mulAssign(.18);
    });
    return;
  }
  if (tag === 'charHairV3') {
    lightResponse(m, light => {
      const up = normalView.y.abs().greaterThan(.98).select(vec3(1,0,0), vec3(0,1,0));
      const tangent = up.sub(normalView.mul(up.dot(normalView))).normalize();
      const variation = uv().x.mul(58).add(uv().y.mul(12).sin().mul(1.4)).sin().mul(.28).add(.72);
      const band = tangent.dot(positionViewDirection).pow(2).oneMinus().max(0).pow(5);
      const ambient = light.indirectDiffuse.add(light.directDiffuse).dot(vec3(.533)).clamp();
      const sheen = mix(diffuseColor.rgb, vec3(1,.96,.9), .14);
      light.directSpecular.mulAssign(.32).addAssign(sheen.mul(band).mul(variation).mul(.12).mul(ambient));
      light.indirectSpecular.mulAssign(.24).addAssign(diffuseColor.rgb.mul(facing.oneMinus().pow(3)).mul(.09).mul(ambient));
    });
    return;
  }
  const grain = p.x.mul(240).add(p.y.mul(210).sin()).sin().mul(p.z.mul(240).add(p.y.mul(170)).sin())
    .mul(smoothstep(2.5, 11, positionView.length()).oneMinus());
  // Atlas alpha masks eyes and teeth out of skin tint, it isn't transparency.
  const face = m.map ? materialReference('map', 'texture') : vec4(1,1,1,0);
  const eye = smoothstep(.55, .92, face.a);
  const lips = smoothstep(.2, .38, face.r.sub(face.g)).mul(eye.oneMinus());
  m.colorNode = materialReference('color', 'color').mul(grain.mul(.02).add(1));
  const diffuse = m.setupDiffuseColor;
  m.setupDiffuseColor = function(builder) {
    diffuse.call(this, builder);
    diffuseColor.rgb.assign(mix(diffuseColor.rgb.mul(face.rgb), face.rgb, face.a));
    if (ink) {
      const mask = TSL.texture(ink, TSL.attribute('_ink','vec2')).onObjectUpdate(({material}) => material.inkMap);
      diffuseColor.rgb.mulAssign(mix(vec3(1), vec3(.08,.14,.18), mask.r));
    }
  };
  const rough = materialRoughness.add(grain.mul(.045)).clamp(.08,.92);
  m.roughnessNode = mix(mix(rough, .34, lips.mul(.68)), .08, eye.mul(.92));
  lightResponse(m, light => {
    const weights = vec3(.299,.587,.114);
    const direct = light.directDiffuse.dot(weights);
    const term = smoothstep(0,.16,direct.add(light.indirectDiffuse.dot(weights))).mul(smoothstep(.16,.92,direct).oneMinus());
    const warm = mix(diffuseColor.rgb, vec3(.88,.32,.2).mul(diffuseColor.r.max(.1)), .45);
    light.directDiffuse.addAssign(warm.mul(term).mul(.26).mul(eye.oneMinus()));
    light.indirectSpecular.mulAssign(mix(.45, 1, eye));
    const bright = smoothstep(.12,.55,face.rgb.dot(vec3(.333)));
    light.directSpecular.addAssign(vec3(.22).mul(facing.pow(6)).mul(eye).mul(bright));
  });
}
