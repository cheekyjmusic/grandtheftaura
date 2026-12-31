import { ANCHORS } from '../worldPlan.js';
import { TSL } from '../gpu.js';
import { inView } from './shared.js';

const weatherNodes = new WeakMap();
function live(source) {
  if (!weatherNodes.has(source)) {
    weatherNodes.set(source, TSL.uniform(source.value).setGroup(TSL.renderGroup).onRenderUpdate(() => source.value));
  }
  return weatherNodes.get(source);
}

const shader = /* wgsl */ `fn soakedSurface(color: vec3f, rough: f32, vWetWorldPos: vec3f, vWetWorldNorm: vec3f,
  cameraPosition: vec3f, uWetness: f32, uPuddleLevel: f32, uRainIntensity: f32, uWetTime: f32,
  uPuddleSkyCol: vec3f, uWetDarken: f32, uWetRough: f32, uWetPuddleScale: f32,
  uSnowAccumulation: f32, uIndoors: f32, uIndoorBounds: vec4f) -> mat3x3f {
  var base = color;
  var roughnessFactor = rough;
  var wetAmount: f32 = 0.0;
  var wetPuddle: f32 = 0.0;
  var wetDistSq: f32 = 1e9;
  var wetRippleData: vec3f = vec3f(0.0);
  var indoorSurface: f32 = 0.0;
  if (uIndoors > 0.5) {
    indoorSurface = step(uIndoorBounds.x, vWetWorldPos.x) * step(vWetWorldPos.x, uIndoorBounds.y)
                  * step(uIndoorBounds.z, vWetWorldPos.z) * step(vWetWorldPos.z, uIndoorBounds.w);
  }
  if (uWetness > 0.002 && indoorSurface < 0.5) {
    let wetUpMask = clamp(vWetWorldNorm.y, 0.0, 1.0);
    let wetExposure = mix(0.38, 1.0, smoothstep(0.15, 0.85, wetUpMask));
    wetAmount = uWetness * wetExposure;

    if (uWetPuddleScale > 0.01 && uPuddleLevel > 0.002 && wetUpMask > 0.90) {
      let pMacro = wetNoise2(vWetWorldPos.xz * 0.11 + vec2f(3.7, 9.2));
      if (pMacro > 0.305) {
        let pDetail = wetNoise2(vWetWorldPos.xz * 0.31 - vec2f(1.4, 5.1));
        let pMask = pMacro * 0.72 + pDetail * 0.28;
        wetPuddle = smoothstep(0.90, 0.98, wetUpMask)
                  * smoothstep(0.50, 0.72, pMask)
                  * uPuddleLevel * uWetPuddleScale;
      }
    }

    var soakFactor: f32 = mix(1.0, uWetDarken, wetAmount);
    soakFactor *= mix(1.0, 0.62, wetPuddle);
    base *= soakFactor;

    let needRippleDist = wetPuddle > 0.01 || (uRainIntensity > 0.03 && wetUpMask > 0.58);
    if (needRippleDist) {
      let wetToCam = cameraPosition - vWetWorldPos;
      wetDistSq = dot(wetToCam, wetToCam);
      if (wetPuddle > 0.01 && wetDistSq > 1e-8) {
        let wetViewDir = wetToCam * inverseSqrt(wetDistSq);
        let wetNdotV = clamp(dot(vWetWorldNorm, wetViewDir), 0.0, 1.0);
        let wetOmv = 1.0 - wetNdotV;
        let wetOmv2 = wetOmv * wetOmv;
        let wetFresnel = wetOmv2 * wetOmv2;
        base = mix(base, uPuddleSkyCol, wetPuddle * clamp(wetFresnel * 0.72 + 0.06, 0.0, 0.78));
      }
      if (uRainIntensity > 0.03 && ((wetPuddle > 0.03 && wetDistSq < 784.0) || (wetUpMask > 0.58 && wetDistSq < 256.0))) {
        let dist = sqrt(max(wetDistSq, 1e-8));
        let pFade = select(0.,1.0 - smoothstep(8.0,28.0,dist),wetPuddle > 0.03);
        let sFade = (1.0 - smoothstep(7.0, 16.0, dist)) * smoothstep(0.58, 0.88, wetUpMask);
        if (pFade > 0.005 || sFade > 0.005) {
          wetRippleData = wetRainRipples(vWetWorldPos.xz, uWetTime, uRainIntensity, wetPuddle, sFade);
          wetRippleData *= vec3f(vec2f(0.19 * pFade * uRainIntensity),1.);
          let spAmt = wetRippleData.z * sFade * uRainIntensity;
          wetRippleData.z = spAmt;
          if (spAmt > 0.005) {
            let drySpot = base * 0.68;
            let wetGlint = mix(uPuddleSkyCol * 1.32, vec3f(0.86, 0.91, 0.98), 0.45);
            let splatterCol = mix(drySpot, wetGlint, smoothstep(0.18, 0.65, wetAmount));
            base = mix(base, splatterCol, clamp(spAmt * 0.54, 0.0, 0.60));
          }
        }
      }
    }
  }
  var snowAmount: f32 = 0.0;
  if (uSnowAccumulation > 0.001 && indoorSurface < 0.5) {
    let snowRegion = step(${ANCHORS.frost.x0}.0, vWetWorldPos.x) * step(vWetWorldPos.x, ${ANCHORS.frost.x1}.0)
                     * step(-637.0, vWetWorldPos.z) * step(vWetWorldPos.z, -410.0);
    if (snowRegion > 0.5) {
      snowAmount = uSnowAccumulation * smoothstep(0.25, 0.82, clamp(vWetWorldNorm.y, 0.0, 1.0));
      base = mix(base, vec3f(0.88, 0.93, 0.98), snowAmount);
      wetPuddle *= (1.0 - snowAmount);
    }
  }
  if (wetAmount > 0.002) {
    roughnessFactor = mix(roughnessFactor, min(roughnessFactor, uWetRough), wetAmount);
    if (wetPuddle > 0.002) {
      roughnessFactor = mix(roughnessFactor, 0.032, wetPuddle);
    }
    if (wetRippleData.z > 0.015 && snowAmount < 0.3) {
      roughnessFactor = mix(roughnessFactor, 0.08, clamp(wetRippleData.z * 0.55, 0.0, 0.60));
    }
  }
  if (snowAmount > 0.001) {
    roughnessFactor = mix(roughnessFactor, 0.88, snowAmount);
  }
  let ripple = select(0., wetPuddle * .9, wetPuddle > .03 && dot(wetRippleData.xy, wetRippleData.xy) > 1e-6);
  return mat3x3f(base, vec3f(roughnessFactor, wetRippleData.xy), vec3f(ripple));
}

fn wetHash21(src: vec2f) -> f32 {
  var p = fract(src * vec2f(123.34, 456.21));
  p += vec2f(dot(p, p + vec2f(45.32)));
  return fract(p.x * p.y);
}

fn wetHash32(p: vec2f) -> vec3f {
  var p3: vec3f = fract(p.xyx * vec3f(0.1031, 0.1030, 0.0973));
  p3 += vec3f(dot(p3, p3.yxz + vec3f(33.33)));
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}

fn wetNoise2(p: vec2f) -> f32 {
  let i = floor(p);
  var f: vec2f = fract(p);
  f = f * f * (vec2f(3.0) - 2.0 * f);
  return mix(
    mix(wetHash21(i), wetHash21(i + vec2f(1.0, 0.0)), f.x),
    mix(wetHash21(i + vec2f(0.0, 1.0)), wetHash21(i + vec2f(1.0, 1.0)), f.x),
    f.y
  );
}

fn wetRainRipples(xz: vec2f, t: f32, rainAmt: f32, inPuddle: f32, wantSplash: f32) -> vec3f {
  var grad: vec2f = vec2f(0.0);
  var splash: f32 = 0.0;
  let spawnGate = mix(0.26, 0.94, rainAmt);
  for (var i = 0; i < 2; i++) {
    if (i == 1 && rainAmt <= 0.34) { continue; }
    let fi = f32(i);
    let uv = xz * (2.25 + fi * 0.95) + vec2f(fi * 17.3, fi * 29.1);
    let cell = floor(uv);
    let f = fract(uv) - vec2f(0.5);
    let rnd = wetHash32(cell + vec2f(fi * 13.7));
    if (rnd.z > spawnGate) { continue; }
    let phase = fract(t * (1.32 + rnd.x * 0.54) + rnd.y * 7.0);
    let center = (rnd.xy - vec2f(0.5)) * 0.44;
    let d = f - center;
    let d2 = dot(d, d);
    if (d2 > 0.22) { continue; }

    let dist = sqrt(max(d2, 1e-8));
    if (inPuddle > 0.03) {
      let radius = phase * 0.42;
      let delta = dist - radius;
      let env = max(0.0, 1.0 - abs(delta) * 14.5);
      let env2 = env * env;
      if (env2 > 0.001) {
        let wave = sin(delta * 56.0);
        let fade = (1.0 - phase) * smoothstep(0.0, 0.06, phase);
        grad += (d / dist) * (env2 * wave * fade);
      }
    }

    if (wantSplash > 0.0 && phase < 0.42) {
      let spT = phase * 2.38095;
      let dir = d / dist;
      let rv = rnd.xy - vec2f(0.5);
      let rl2 = dot(rv, rv);
      let rot = select(vec2f(1.,0.), rv * inverseSqrt(max(rl2,1e-4)), rl2 > 1e-4);
      let c = dir.x * rot.x + dir.y * rot.y;
      let s = dir.y * rot.x - dir.x * rot.y;
      let c2 = c * c;
      let lobe = 0.58 + 0.42 * (c * (16.0 * c2 * c2 - 20.0 * c2 + 5.0));
      let burstR = (0.045 + spT * 0.165) * mix(0.65, 1.15, max(0.0, lobe));
      let rim = max(0.0, 1.0 - abs(dist - burstR) * 26.0);
      let core = max(0.0, 1.0 - dist * (14.0 + spT * 18.0));
      let finger = smoothstep(0.35, 0.85, lobe + s * 0.18);
      let fadeSp = (1.0 - spT * spT) * smoothstep(0.0, 0.08, spT);
      splash = max(splash, (core * 0.90 + rim * finger * 0.85) * fadeSp);
    }
  }
  return vec3f(grad, splash);
}
`;

export function wetSurface(m, weather, profile) {
  const { vec3, vec4, mix, wgslFn, cameraPosition, positionWorld, normalWorldGeometry,
    materialColor, materialNormal, materialRoughness } = TSL;
  const base = vec4(m.colorNode || materialColor);
  const result = wgslFn(shader)(base.rgb, m.roughnessNode || materialRoughness, positionWorld,
    normalWorldGeometry, cameraPosition, live(weather.uWetness), live(weather.uPuddleLevel),
    live(weather.uRainIntensity), live(weather.uTime), live(weather.uPuddleSkyCol),
    profile.darken, profile.wetRough, profile.puddleScale, live(weather.uSnowAccumulation),
    live(weather.uIndoors), live(weather.uIndoorBounds)).toVar();
  const detail = result.element(1);
  const ripple = inView(vec3(detail.y, 1, detail.z)).normalize();
  m.colorNode = vec4(result.element(0), base.a);
  m.roughnessNode = detail.x;
  m.normalNode = mix(m.normalNode || materialNormal, ripple, result.element(2).x).normalize();
}
