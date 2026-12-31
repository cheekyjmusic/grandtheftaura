import { TSL, GPU, addMaterialEffect } from '../gpu.js';
import { gameState } from '../state.js';
import { airUniforms } from '../renderDistance.js';
import { instanceFrame, live } from './shared.js';
import { skyline, GRID, CELL, NEIGHBORS } from '../towerReflections.js';

const world = /* wgsl */ `fn worldReflect(vGlassPosW:vec3f, R_g:vec3f, detail:f32, uAirColor:vec3f, uAirHaze:vec3f, uAirDay:f32, uAirGlow:vec3f, uAirSun:vec3f,
  uAirTop:vec3f, uAirHorizon:vec3f, towers:texture_2d<f32>) -> vec4f {
  let upMask = smoothstep(-0.04, 0.04, R_g.y);

  let fogC = uAirColor;
  let warmth = clamp((fogC.r - fogC.b) * 2.4, 0.0, 1.0);
  let nightFactor = 1.0 - uAirDay;
  var upperRefl: vec3f = skyRadiance(R_g,uAirTop,uAirHorizon,uAirColor,uAirHaze,uAirGlow,uAirSun);
  let cloud = smoothstep(0.22, 0.86, sin(R_g.x * 4.2 + R_g.z * 3.1) * cos(R_g.z * 4.9 - R_g.x * 2.3) * 0.5 + 0.5);
  let cloudCol = uAirHaze * 0.65 + uAirGlow * 0.28;
  upperRefl = mix(upperRefl, cloudCol, cloud * 0.20 * smoothstep(0.02, 0.35, R_g.y));

  let ground = mix(vec3f(0.022, 0.028, 0.044), fogC * 0.34, smoothstep(-0.38, 0.0, R_g.y));
  var envRefl = mix(ground, upperRefl, upMask);

  let az = atan2(R_g.z, R_g.x) * 38.0;
  let roof = 0.015 + 0.085 * fract(sin(floor(az)) * 43758.5453);
  let city = (1.0 - smoothstep(roof - 0.004, roof + 0.004, R_g.y)) * upMask;
  envRefl = mix(envRefl, fogC * 0.46, city * 0.8);

  // Intersect the reflected ray with adjacent towers. Reject negative
  // entry distances so a pane recessed inside its own shaft never sees it.
  let cell = vec2i(floor(vGlassPosW.xz / ${CELL}.0)) + vec2i(${GRID/2});
  let inv = 1.0 / select(R_g, vec3f(.00001), abs(R_g) < vec3f(.00001));
  var nearest = 320.0;
  let count = i32(detail) * ${NEIGHBORS};
  var face = vec3f(0.);
  for (var i = 0; i < count; i++) {
    let box = textureLoad(towers, vec2i(cell.x * ${NEIGHBORS} + i, cell.y), 0);
    if (box.w == 0.) { break; }
    let size = vec2f(floor(box.w / 4096.), box.w % 4096.) / 16.;
    let a = (vec3f(box.x - size.x, 0., box.y - size.y) - vGlassPosW) * inv;
    let b = (vec3f(box.x + size.x, box.z, box.y + size.y) - vGlassPosW) * inv;
    let lo = min(a,b);
    let hi = max(a,b);
    let d = max(max(lo.x,lo.z),lo.y);
    if (d > 1. && d < nearest && d < min(min(hi.x,hi.z),hi.y)) {
      nearest = d;
      face = step(vec3f(d), lo);
    }
  }
  let cover = 1. - smoothstep(200.,320.,nearest);
  if (cover > 0.) {
    let hit = vGlassPosW + R_g * nearest;
    let bay = vec2f(hit.x + hit.z, hit.y) / vec2f(2.7,4.8);
    let paneMask = step(.12,fract(bay.x)) * step(.27,fract(bay.y)) * (1. - face.y);
    let lit = step(.72,fract(dot(floor(bay),vec2f(.618,.373))));
    let shade = dot(face,vec3f(.16,.36,.27)) * (1. - .43 * paneMask);
    let facade = fogC * shade + vec3f(.46,.32,.17) * (paneMask * lit * nightFactor);
    envRefl = mix(envRefl,facade,cover);
  }
  return vec4f(envRefl, cover);
}
`;
const sky = /* wgsl */ `fn skyRadiance(ray:vec3f, uAirTop:vec3f, uAirHorizon:vec3f, uAirColor:vec3f,
  uAirHaze:vec3f, uAirGlow:vec3f, uAirSun:vec3f) -> vec3f {
  let h = max(ray.y, 0.0);
  let blue = mix(uAirHorizon, uAirTop, sqrt(h));
  var sky: vec3f = mix(uAirColor, blue, smoothstep(0.0, 0.38, h));
  sky += (uAirHaze - uAirColor) * (0.28 * smoothstep(0.0, 0.12, h)
    * (1.0 - smoothstep(0.12, 0.46, h)));
  let facing = max(dot(ray, uAirSun), 0.0);
  var lobe: f32 = facing * facing;
  lobe *= lobe * lobe;
  return sky + uAirGlow * (0.12 * lobe + 0.32 * lobe * lobe);
}
`;
let shared;
const includes = () => shared ??= (() => { const s = TSL.wgslFn(sky); return [s, TSL.wgslFn(world, [s])]; })();

const shader = /* wgsl */ `fn pane(vGlassPosW:vec3f, vGlassNormW:vec3f, vGlassToCam:vec3f, vGlassUv:vec2f,
  vTowerSeed:f32, body:vec3f, front:bool, uMode:f32, uBaseAlpha:f32, uReflectStrength:f32,
  uPaneShimmer:f32, uAirColor:vec3f, uAirHaze:vec3f, uAirDay:f32, uAirGlow:vec3f, uAirSun:vec3f,
  uAirTop:vec3f, uAirHorizon:vec3f, sunCol:vec3f, towers:texture_2d<f32>) -> vec4f {
  let N_f = normalize(vGlassNormW) * (select(-1.,1.,front));
  let B_ref = select(vec3f(0.0, 0.0, 1.0), vec3f(0.0, 1.0, 0.0), abs(N_f.y) < 0.99);
  let T_f = normalize(cross(B_ref, N_f));
  let B_f = normalize(cross(N_f, T_f));

  let V_g = normalize(vGlassToCam);
  let camDist = length(vGlassToCam);
  let nearAa = clamp(camDist * 0.0022, 0.006, 0.055);
  let detailFade = 1.0 - smoothstep(140.0, 360.0, camDist);

  // Tangent-aligned per-pane reflection warp (subtle oil-canning of real glass panels)
  var N_pane: vec3f = N_f;
  if (uPaneShimmer > 0.01) {
    let pId = select(floor(vec2f((vGlassPosW.x + vGlassPosW.z) * 0.34, vGlassPosW.y * 0.28)), floor(vGlassUv), uMode < 0.5);
    let j = (fract(sin(pId * vec2f(127.1, 311.7) + vec2f(vTowerSeed * 17.3)) * 43758.5453) - vec2f(0.5))
           * (0.012 * uPaneShimmer);
    N_pane = normalize(N_f + T_f * j.x + B_f * (j.y * 0.62));
  }

  let ndotv = clamp(abs(dot(N_pane, V_g)), 0.0, 1.0);
  let coating = select(0.19, 0.52, uMode < 1.5);
  let fresnel = coating + (1.0 - coating) * pow(1.0 - ndotv, 4.0);

  let R_g = reflect(-V_g, N_pane);
  let w = worldReflect(vGlassPosW, R_g, select(0.,1.,camDist < 450.), uAirColor, uAirHaze, uAirDay, uAirGlow, uAirSun, uAirTop, uAirHorizon, towers);
  var envRefl = w.rgb;
  let cover = w.a;
  let fogC = uAirColor;
  let warmth = clamp((fogC.r - fogC.b) * 2.4, 0.0, 1.0);
  let nightFactor = 1.0 - uAirDay;
  envRefl *= clamp(vec3f(.48) + sqrt(body) * 1.35, vec3f(.48), vec3f(1.));

  let sunAlign = max(dot(R_g, uAirSun), 0.0) * (1. - cover);
  let sunSpec = pow(max(sunAlign, 0.0001), 180.0) * 1.15 + pow(max(sunAlign, 0.0001), 22.0) * 0.16;

  if (uMode > 1.5 && uMode < 2.5) {
    // Mode 2: See-through lobby glazing (transparent DoubleSide)
    let sideScale = select(0.20, 1.0, front);
    var reflWeight: f32 = clamp(fresnel * uReflectStrength * sideScale, 0.04, 0.88);
    let glassBody = body * select(0.30,0.55,front);
    let finalLobby = mix(glassBody, envRefl, reflWeight) + sunCol * (sunSpec * 0.75 * sideScale);
    let baseA = select((uBaseAlpha * 0.52), uBaseAlpha, front);
    let finalAlpha = clamp(baseA + reflWeight * 0.58 + sunSpec * 0.42 * sideScale, 0.11, 0.90);
    return vec4f(finalLobby, finalAlpha);
  } else if (uMode >= 2.5) {
    // Mode 3: Opaque reflective structural glass fin (no interior rooms)
    var reflWeight: f32 = clamp(fresnel * 0.85 + 0.16, 0.18, 0.92);
    let finCol = mix(body * 0.52, envRefl, reflWeight) + sunCol * (sunSpec * 0.90);
    return vec4f(finCol, 1.0);
  } else {
    // Modes 0 (curtainWall) & 1 (pane): Opaque 3D parallax interior-mapped offices
    let isCurtain = uMode < 0.5;
    let fuvX = select(clamp(vGlassUv.x, 0.0, 1.0), fract(vGlassUv.x), isCurtain);
    let fuvY = select(clamp(vGlassUv.y, 0.0, 1.0), fract(vGlassUv.y), isCurtain);

    let roomCell = select(floor(vec2f((vGlassPosW.x + vGlassPosW.z) * 0.34, vGlassPosW.y * 0.28)), vec2f(floor(vGlassUv.x * 0.5), floor(vGlassUv.y)), isCurtain);

    let p_x = select(fuvX, fract(vGlassUv.x * 0.5), isCurtain);
    let p_y = select(fuvY, clamp((fuvY - 0.24) / 0.67, 0.0, 1.0), isCurtain);
    let roomDepth = select(0.85, 1.05, isCurtain);

    let rayIn = vec3f(dot(-V_g, T_f), dot(-V_g, B_f), dot(-V_g, N_f));
    let rz = max(-rayIn.z, 0.001);
    let tx = axisHit(rayIn.x,p_x);
    let ty = axisHit(rayIn.y,p_y);
    let tz = roomDepth / rz;
    let tMin = min(tz, min(tx, ty));
    let hitXY = vec2f(p_x, p_y) + rayIn.xy * tMin;
    let hitZ = clamp((rz * tMin) / roomDepth, 0.0, 1.0);

    // Per-room + per-floor occupancy & lighting palette
    let r1 = fract(sin(dot(roomCell + vec2f(vTowerSeed * 19.3), vec2f(127.1, 311.7))) * 43758.5453);
    let r2 = fract(sin(dot(roomCell + vec2f(vTowerSeed * 7.7 + 4.2), vec2f(269.5, 183.3))) * 43758.5453);
    let rFloor = fract(sin(dot(vec2f(roomCell.y, vTowerSeed * 13.1), vec2f(41.7, 93.1))) * 43758.5453);

    let litProb = mix(0.28, 0.56, max(nightFactor, warmth * 0.55));
    let floorBias = select(select(0.,-.18,rFloor < .22),.24,rFloor > .62);
    let thr = clamp(1.0 - (litProb + floorBias), 0.08, 0.92);
    let isLit = smoothstep(thr - 0.05, thr + 0.05, r1);
    let lightLevel = mix(0.06, mix(0.45, 1.0, r2), isLit);

    let warmLight = vec3f(1.00, 0.72, 0.38);
    let coolLight = vec3f(0.76, 0.88, 1.00);
    let lightColor = mix(warmLight, coolLight, smoothstep(0.35, 0.78, fract(r2 * 3.7)));

    var roomCol: vec3f = vec3f(0.025, 0.032, 0.044) + lightColor * lightLevel * isLit * 0.3;
    if (camDist > 80.0) {}
    else if (ty <= tz && ty <= tx) {
      if (rayIn.y > 0.0) {
        let fixture = (1.0 - smoothstep(0.20, 0.24, abs(hitXY.x - 0.5)))
                      * (1.0 - smoothstep(0.14, 0.19, abs(hitZ - 0.48)));
        roomCol = vec3f(0.11, 0.12, 0.14) * lightLevel + lightColor * fixture * isLit * 0.92;
      } else {
        let floorBase = mix(vec3f(0.04, 0.035, 0.032), vec3f(0.03, 0.04, 0.055), step(0.5, r2));
        roomCol = floorBase * mix(0.95, 0.45, hitZ) * (0.40 + lightLevel * 1.10);
      }
    } else if (tx <= tz) {
      roomCol = vec3f(0.10, 0.098, 0.095) * mix(0.85, 0.42, hitZ) * (0.32 + lightLevel * 0.85);
    } else {
      let furniture = step(hitXY.y, 0.26 + 0.10 * fract(r1 * 5.3))
                      * step(0.12, hitXY.x) * step(hitXY.x, 0.88);
      let wallBase = mix(vec3f(0.09, 0.095, 0.105), vec3f(0.11, 0.10, 0.088), fract(r2 * 2.3));
      roomCol = mix(wallBase, wallBase * 0.36, furniture * 0.72);
      let wash = 0.55 + 0.45 * smoothstep(0.15, 0.95, hitXY.y);
      roomCol *= wash * (0.28 + lightLevel * 1.05);
    }

    roomCol *= mix(vec3f(0.76, 0.83, 0.92), lightColor, 0.65 * isLit);
    let intVis = mix(0.56, 1.24, max(nightFactor, warmth * 0.68));
    roomCol *= intVis;

    // Randomized interior roller shades / Venetian blinds
    let blindDrop = select(0.0, mix(0.16, 0.74, fract(r1 * 7.13)), r2 > 0.32);
    let inBlind = smoothstep(1.0 - blindDrop - 0.015, 1.0 - blindDrop + 0.015, p_y);
    let slats = 0.84 + 0.16 * sin(p_y * 120.0) * detailFade;
    let blindCol = mix(vec3f(0.09, 0.10, 0.12), vec3f(0.30, 0.26, 0.22) * (0.35 + lightLevel * 0.75), isLit * 0.65 + 0.22);
    roomCol = mix(roomCol, blindCol * slats, inBlind * 0.80);

    // Architectural glass tint filter over interior room
    let tintFilter = clamp(body * 1.95 + vec3f(0.24), vec3f(0.32), vec3f(1.0));
    roomCol *= tintFilter;

    var reflWeight: f32 = 0.90 + 0.08 * fresnel;
    reflWeight *= mix(1.0, 0.60, isLit * max(nightFactor, warmth * 0.45));
    var finalGlass: vec3f = mix(roomCol, envRefl, reflWeight) + sunCol * (sunSpec * 0.82);

    if (isCurtain) {
      // Solid dark shadow-box spandrel glass hiding slab edges
      let loSp = 1.0 - smoothstep(0.22 - nearAa * 0.5, 0.24 + nearAa * 0.5, fuvY);
      let hiSp = smoothstep(0.90 - nearAa * 0.5, 0.92 + nearAa * 0.5, fuvY);
      let spandrelMask = clamp(loSp + hiSp, 0.0, 1.0);
      let spandrelCol = body * 0.22 + vec3f(0.014, 0.018, 0.028);
      let spRefl = clamp(fresnel * 0.92 + 0.18, 0.20, 0.90);
      let spandrelFinal = mix(spandrelCol, envRefl * 0.78, spRefl * 0.72) + sunCol * (sunSpec * 0.62);
      finalGlass = mix(finalGlass, spandrelFinal, spandrelMask);

      // Distance-smoothed vertical mullions & horizontal transom bars
      let mW = max(0.030, nearAa * 0.65);
      let vertMul = 1.0 - smoothstep(mW * 0.7, mW * 1.3, min(fuvX, 1.0 - fuvX));
      let hTrans = 1.0 - smoothstep(mW * 0.45, mW * 1.05, min(abs(fuvY - 0.235), abs(fuvY - 0.91)));
      let mulMask = clamp(max(vertMul, hTrans), 0.0, 1.0) * (1.0 - smoothstep(220.0, 480.0, camDist) * 0.5);
      let mulCol = mix(vec3f(0.06, 0.075, 0.095), envRefl * 0.48, 0.35);
      finalGlass = mix(finalGlass, mulCol, mulMask);
    } else {
      // Subtle recessed reveal shadow around individual slab/brutalist window panes
      let frameDist = min(min(p_x, 1.0 - p_x), min(p_y, 1.0 - p_y));
      let edgeAO = mix(0.56, 1.0, smoothstep(0.0, 0.09, frameDist));
      finalGlass *= edgeAO;
    }
    return vec4f(finalGlass, 1.0);
  }

}
fn axisHit(v:f32, p:f32) -> f32 {
  if (abs(v) < .0005) { return 1e5; }
  return (step(0.,v)-p)/v;
}

`;

export function architecturalGlass(m, mode, baseAlpha, strength, shimmer, air, sun) {
  const { positionWorld, normalWorldGeometry, cameraPosition, uv, modelWorldMatrix,
    vec2, materialColor, frontFacing, wgslFn, uniform } = TSL;
  const seed = modelWorldMatrix.element(3).xz.mul(.09).floor().dot(vec2(12.9898,78.233))
    .sin().mul(43758.5453).fract();
  const sunlight = uniform(sun.color).mul(uniform(sun.intensity).onRenderUpdate(() => sun.intensity)).clamp(0,2.2);
  m.fragmentNode = wgslFn(shader, includes())(positionWorld, normalWorldGeometry, cameraPosition.sub(positionWorld),
    uv(), seed, materialColor.rgb, frontFacing, mode, baseAlpha, strength, shimmer,
    live(air.uAirColor), live(air.uAirHaze), live(air.uAirDay), live(air.uAirGlow),
    live(air.uAirSun), live(air.uAirTop), live(air.uAirHorizon), sunlight, TSL.texture(skyline));
}

const reflection = () => {
  const { positionWorld:p, cameraPosition, normalWorld } = TSL, a = airUniforms;
  const V = cameraPosition.sub(p).normalize();
  const N = normalWorld.mul(normalWorld.dot(V).sign());
  const color = includes()[1](p, V.negate().reflect(N), 1, live(a.uAirColor), live(a.uAirHaze), live(a.uAirDay),
    live(a.uAirGlow), live(a.uAirSun), live(a.uAirTop), live(a.uAirHorizon), TSL.texture(skyline)).xyz;
  return { color, fresnel: N.dot(V).abs().saturate().oneMinus().pow(4) };
};

// The player's own cabin is clear in first person; every other view is dark mirror tint.
export const cabin = { fleet: [] };
function inCabin(object) {
  if (!gameState.inCar || gameState.thirdPerson) return 0;
  const root = cabin.fleet[gameState.activeCarIndex]?.root;
  for (let o = object; o; o = o.parent) if (o === root) return 1;
  return 0;
}

export function vehicleGlass(m) {
  if (!GPU) return;
  m.forceSinglePass = true; // one draw per window instead of two
  addMaterialEffect(m, node => {
    const { vec3, vec4, float, mix, uniform } = TSL;
    const inside = uniform(0).onObjectUpdate(({ object }) => inCabin(object));
    const r = reflection(), outside = inside.oneMinus();
    node.colorNode = vec4(mix(vec3(.004,.008,.011), vec3(.05,.09,.1), inside), 1);
    node.emissiveNode = r.color.mul(r.fresnel.mul(.72).add(.24)).mul(outside);
    node.opacityNode = mix(float(.93).add(r.fresnel.mul(.06)), float(.08), inside);
  }, 'vehicle-glass');
}

export function windowGlass(m, night) {
  const { vec2, vec3, vec4, modelWorldMatrix, positionWorld:p, materialEmissive, materialRoughness,
    positionViewDirection, normalViewGeometry, materialColor, materialOpacity,
    step, smoothstep, varying, mix } = TSL;
  const center = modelWorldMatrix.mul(instanceFrame().element(3)).xyz;
  const id = varying(center.mul(1.7).floor().dot(vec3(12.9898,78.233,37.719)).sin().mul(43758.5453).fract());
  const lit = step(.5,id).mul(live(night));
  const warm = id.mul(9.17).fract().mul(.45).add(.55);
  const glow = mix(vec3(1,.74,.38),vec3(.72,.86,1),step(.86,id.mul(3.7).fract()));
  const r = reflection();
  const mirror = r.fresnel.mul(.5).add(.3).mul(lit.mul(.75).oneMinus());
  m.emissiveNode = materialEmissive.add(glow.mul(lit).mul(warm).mul(1.25)).add(r.color.mul(mirror));
  const fresnel = positionViewDirection.dot(normalViewGeometry).abs().saturate().oneMinus().pow(3);
  const coord = p.dot(vec3(1,.55,.8).normalize()).mul(.17).add(id.mul(.3)).fract();
  const band = smoothstep(.30,.42,coord).sub(smoothstep(.50,.66,coord));
  const noise = point => {
    const hash = a => {
      const uv = a.mul(vec2(123.34,456.21)).fract();
      const v = uv.add(uv.dot(uv.add(45.32)));
      return v.x.mul(v.y).fract();
    };
    const pos = point.floor(), f = smoothstep(0,1,point.fract());
    return mix(mix(hash(pos),hash(pos.add(vec2(1,0))),f.x),mix(hash(pos.add(vec2(0,1))),hash(pos.add(1)),f.x),f.y);
  };
  const dirt = noise(p.xy.add(p.zy).mul(2.3)).mul(.6).add(noise(p.xz.mul(7).add(p.y.mul(5))).mul(.4));
  const sheen = fresnel.mul(.55).add(band.mul(.22)).clamp(0,.8);
  const base = vec4(m.colorNode || materialColor);
  m.colorNode = vec4(mix(base.rgb,vec3(.8,.9,1),sheen).mul(mirror.oneMinus()),base.a);
  m.opacityNode = materialOpacity.add(.22).add(lit.mul(.22)).min(.88).add(fresnel.mul(.45)).add(band.mul(.1))
    .add(dirt.sub(.5).mul(.07)).clamp(0,.92);
  m.roughnessNode = materialRoughness.add(dirt.sub(.4).mul(.10)).clamp(.02,.5);
}
