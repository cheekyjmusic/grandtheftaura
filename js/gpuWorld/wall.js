import { GPU, TSL } from '../gpu.js';
import { faceCoordinates, inView, live, sample } from './shared.js';
import { project } from './surfaces.js';

const shader = /* wgsl */ `fn wallDetail(plane:vec2f, vWdNrm:vec3f, vWdPos:vec3f, toEye:vec3f,
  roughness:f32, uWdDetail:f32, uWdGrime:f32, uWdGrain:f32, uWdBump:f32, uWdTile:f32,
  uWdParallax:f32, uWdTexBump:f32, uWdCavity:f32, uWdBrickBias:f32, uWdBaseY:f32,
  uWdHorizVar:f32, uWdFloorH:f32, uWdPattern:f32, uWdPanelX:f32, uWdPanelY:f32, uWdPanelStr:f32,
  source:texture_2d<f32>, sourceS:sampler, mode:f32) -> mat3x3f {
  var roughnessFactor = roughness;
  let dist = length(toEye);
  let view = toEye / max(dist,.0001);
  let alignment = abs(dot(view,vWdNrm));
  let a = abs(vWdNrm);
  let top = a.y > max(a.x,a.z);
  let rawU = select(vec3f(1.,0.,0.),vec3f(0.,0.,1.),!top && a.x > a.z);
  let rawV = select(vec3f(0.,1.,0.),vec3f(0.,0.,1.),top);
  let tangent = normalize(rawU - dot(rawU,vWdNrm)*vWdNrm);
  let bitangent = normalize(rawV - dot(rawV,vWdNrm)*vWdNrm);
  let uv = plane / max(.001,uWdTile);
  let dx = dpdx(uv);
  let dy = dpdy(uv);
  var hit = uv;
  var wdPomH = .5;
  var wdPomShadow = 1.;
  let wdPomFade = select(0., 1.-smoothstep(5.,26.,dist),mode>0. && uWdDetail>.001);
  if (wdPomFade > .005) {
    if (uWdParallax > .0001) {
      let offset = vec2f(dot(view,tangent),dot(view,bitangent)) * wdPomFade * uWdDetail / (alignment+.42);
      let stride = offset * (min(1.,2.1/max(length(offset),.001)) * uWdParallax / 8.);
      var depth = 1.-tileHeight(source,sourceS,uv,dx,dy,mode,uWdBrickBias);
      var prev = depth;
      var layer = 0.;
      for (var i=0; i<8; i++) {
        if (layer>=depth) { break; }
        prev = depth;
        hit -= stride;
        layer += .125;
        depth = 1.-tileHeight(source,sourceS,hit,dx,dy,mode,uWdBrickBias);
      }
      hit += stride*clamp((layer-depth)/max(prev-depth+.125,.0001),0.,1.);
      wdPomH = tileHeight(source,sourceS,hit,dx,dy,mode,uWdBrickBias);
      let up = vec2f(0.,.425*uWdParallax);
      let h1 = tileHeight(source,sourceS,hit+up,dx,dy,mode,uWdBrickBias);
      let h2 = tileHeight(source,sourceS,hit+up*2.2,dx,dy,mode,uWdBrickBias);
      let shade = max(0.,max(h1-wdPomH-.06,(h2-wdPomH-.14)*.7));
      wdPomShadow = clamp(1.-shade*1.45*wdPomFade*uWdDetail*uWdCavity,.35,1.);
    } else {
      wdPomH = tileHeight(source,sourceS,uv,dx,dy,mode,uWdBrickBias);
    }
  }
  var gain = vec3f(1.);
  var wdPat: vec3f = vec3f(0.5, 0.0, 0.0);
  var wdPatMask: f32 = 0.0;
  if (uWdDetail > 0.001) {
    let wdQ = plane;
    let wdSide = 1.0 - smoothstep(0.55, 0.85, abs(vWdNrm.y));      // vertical faces only
    let wdHorizAmt = mix(uWdHorizVar, 1.0, wdSide);
    let wdBig = wdNoise(wdQ * 0.45 + vec2f(3.1));
    let wdMid = wdNoise(wdQ * 1.9 + vec2f(11.7));
    let wdVar = (wdBig - 0.5) * 0.20 + (wdMid - 0.5) * 0.12;
    let wdViewDist = dist;
    let wdNear = 1.0 - smoothstep(18.0, 50.0, wdViewDist);         // fine detail fades with distance (no shimmer)
    let wdFine = (wdNoise(wdQ * 38.0) - 0.5) * 0.10 * uWdGrain * wdNear;
    // dirt gathers near the ground and streaks down from top edges / floor ledges
    let wdRel = vWdPos.y - uWdBaseY;
    let wdGround = (1.0 - smoothstep(0.0, 2.2, wdRel)) * step(-0.5, wdRel) * wdSide;
    var wdStreak: f32 = wdNoise(vec2f(wdQ.x * 5.5, wdQ.y * 0.35 + 2.0));
    wdStreak = smoothstep(0.55, 0.95, wdStreak) * 0.5 * wdSide;
    var wdDirt: f32 = clamp(wdGround * 0.55 + wdStreak * 0.7, 0.0, 0.85) * uWdGrime;
    if (uWdFloorH > 0.5) {
      let wdFy = fract(max(wdRel, 0.0) / uWdFloorH);
      let wdLedge = smoothstep(0.76, 1.0, wdFy) * wdSide;
      let wdDrip = wdNoise(vec2f(wdQ.x * 3.8, floor(max(wdRel, 0.0) / uWdFloorH) * 7.3 + wdQ.y * 0.22));
      wdDirt = clamp(wdDirt + wdLedge * (0.16 + 0.32 * smoothstep(0.4, 0.9, wdDrip)) * uWdGrime, 0.0, 0.85);
    }
    let wdAO = 1.0 + (wdVar + wdFine) * uWdDetail * wdHorizAmt;
    gain *= wdAO;
    gain = mix(gain, gain * vec3f(0.42, 0.38, 0.34), wdDirt * uWdDetail);
    // Optional architectural pattern (tile grout, cladding seams, louvers, drywall, board-formed concrete)
    if (uWdPattern > 0.5 && uWdPanelStr > 0.001) {
      wdPat = wdPatternEval(wdQ, uWdPattern, uWdPanelX, uWdPanelY, wdViewDist, vWdNrm);
      let wdPatGate = select(1.,wdSide,uWdPattern > 2.5 && uWdPattern < 3.5);
      wdPatMask = wdPat.y * uWdPanelStr * uWdDetail * wdPatGate;
      let wdSeamShade = select(select(.52,.86,uWdPattern > 3.5 && uWdPattern < 4.5),.28,uWdPattern > 2.5 && uWdPattern < 3.5);
      gain *= mix(1.0, wdSeamShade, wdPatMask);
      gain *= 1.0 + wdPat.z * 0.14 * uWdPanelStr * uWdDetail * wdPatGate;
    }
    // Deep mortar cavity AO + overhang contact shadow makes bricks pop even in indirect light
    if (wdPomFade > 0.005) {
      let wdCavityAO = mix(1.0, mix(0.46, 1.12, smoothstep(0.04, 0.86, wdPomH)), wdPomFade * uWdDetail * uWdCavity * wdSide);
      let wdOverhang = mix(1.0, wdPomShadow, wdSide);
      gain *= wdCavityAO * wdOverhang;
    }
  }

  if (uWdDetail > 0.001 && wdPomFade > 0.005 && uWdBrickBias > 0.001 && roughnessFactor > 0.55) {
    let wdSideR = 1.0 - smoothstep(0.55, 0.85, abs(vWdNrm.y));
    let wdBrickTop = smoothstep(0.25, 0.78, wdPomH);
    let wdTargetRough = mix(max(roughnessFactor, 0.94), min(roughnessFactor, 0.78), wdBrickTop);
    roughnessFactor = clamp(mix(roughnessFactor, wdTargetRough, wdPomFade * uWdDetail * wdSideR), 0.05, 1.0);
  }

  if (uWdDetail > 0.001 && wdPatMask > 0.01) {
    let wdSeamRough = select(.84,.90,uWdPattern < 2.5);
    roughnessFactor = clamp(mix(roughnessFactor, max(roughnessFactor, wdSeamRough), wdPatMask), 0.05, 1.0);
  }
  var grad = vec2f(0.);
  if (uWdDetail>.001 && mode>0. && mode<3. && uWdTexBump>.001 && dist<32.) {
    let e = clamp(.008/max(.1,uWdTile),.0012,.006);
    let du = vec2f(e,0.);
    let dv = vec2f(0.,e);
    let x = tileHeight(source,sourceS,hit+du,dx,dy,mode,uWdBrickBias)
          - tileHeight(source,sourceS,hit-du,dx,dy,mode,uWdBrickBias);
    let y = tileHeight(source,sourceS,hit+dv,dx,dy,mode,uWdBrickBias)
          - tileHeight(source,sourceS,hit-dv,dx,dy,mode,uWdBrickBias);
    grad = vec2f(x,y) * uWdTexBump*uWdDetail*(1.-smoothstep(8.,32.,dist));
    grad *= min(1.,2.2/max(length(grad),.0001));
  }
  let louver = uWdPattern > 2.5 && uWdPattern < 3.5;
  let drywall = uWdPattern > 3.5 && uWdPattern < 4.5;
  let gate = select(1.,1.-smoothstep(.55,.85,abs(vWdNrm.y)),louver);
  if (uWdDetail>.001 && uWdPattern>.5 && uWdPanelStr>.001 && gate>.005 && dist<58.) {
    let e = select(select(.014,.025,louver),.006,uWdPattern<1.5);
    let du = vec2f(e,0.);
    let dv = vec2f(0.,e);
    let x = wdPatternEval(plane+du,uWdPattern,uWdPanelX,uWdPanelY,dist,vWdNrm).x
          - wdPatternEval(plane-du,uWdPattern,uWdPanelX,uWdPanelY,dist,vWdNrm).x;
    let y = wdPatternEval(plane+dv,uWdPattern,uWdPanelX,uWdPanelY,dist,vWdNrm).x
          - wdPatternEval(plane-dv,uWdPattern,uWdPanelX,uWdPanelY,dist,vWdNrm).x;
    let strength = select(1.15,.35,drywall)*uWdDetail*gate*uWdPanelStr*(1.-smoothstep(10.,58.,dist));
    let bevel = vec2f(x,y)*strength;
    grad += bevel*min(1.,1.8/max(length(bevel),.0001));
  }
  if (mode<3. && uWdDetail>.001 && dist<40.) {
    let du = vec2f(.008,0.);
    let dv = vec2f(0.,.008);
    let fine = vec2f(wallHeight(plane+du)-wallHeight(plane-du),wallHeight(plane+dv)-wallHeight(plane-dv));
    grad += fine*uWdBump*uWdDetail*(1.-smoothstep(14.,40.,dist))*.45;
  }
  return mat3x3f(gain,vec3f(hit,roughnessFactor),-tangent*grad.x-bitangent*grad.y);
}

fn tileHeight(tex:texture_2d<f32>, s:sampler, uv:vec2f, dx:vec2f, dy:vec2f, mode:f32, bias:f32) -> f32 {
  let texel = textureSampleGrad(tex,s,uv,dx,dy);
  if (mode==3.) { return texel.a; }
  let weights = vec3f(.299,.587,.114);
  var h = select(texel.r,dot(texel.rgb,weights),mode==1.);
  if (bias>.001 && mode==1.) {
    let c = sqrt(max(texel.rgb,vec3f(0.)));
    let chroma = max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b));
    let brick = smoothstep(.05,.14,chroma)*.68 + smoothstep(.02,.55,dot(c,weights))*.32;
    h = mix(h,max(h*.45,brick),bias);
  }
  return smoothstep(.04,.92,h);
}

fn wallHeight(p:vec2f) -> f32 {
  return wdNoise(p*22.)*.55 + wdNoise(p*7.)*.45;
}

fn wdHash(src: vec2f) -> f32 {
  var p = fract(src * vec2f(123.34, 456.21));
  p += vec2f(dot(p, p + vec2f(45.32)));
  return fract(p.x * p.y);
}
fn wdNoise(p: vec2f) -> f32 {
  let i = floor(p); var f: vec2f = fract(p);
  f = f * f * (vec2f(3.0) - 2.0 * f);
  let a = wdHash(i); let b = wdHash(i + vec2f(1.0, 0.0));
  let c = wdHash(i + vec2f(0.0, 1.0)); let d = wdHash(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
fn wdPatternEval(q: vec2f, pat: f32, px: f32, py: f32, camDist: f32, vWdNrm: vec3f) -> vec3f {
  if (pat < 0.5) { return vec3f(0.5, 0.0, 0.0); }
  let sz = vec2f(max(px, 0.08), max(py, 0.08));
  let gUv = q / sz;
  let aa = clamp(camDist * 0.0020, 0.004, 0.045);

  if (pat < 1.5) {
    // Pattern 1: Ceramic / stone tile grid (running-bond stagger on vertical walls)
    let rowIdx = floor(gUv.y);
    let isWall = 1.0 - smoothstep(0.55, 0.85, abs(vWdNrm.y));
    let tUv = vec2f(gUv.x + fract(rowIdx * .5) * isWall, gUv.y);
    let tId = floor(tUv);
    let tf = fract(tUv);
    let eX = min(tf.x, 1.0 - tf.x) * sz.x;
    let eY = min(tf.y, 1.0 - tf.y) * sz.y;
    let gW = max(0.008, aa * 0.25);
    let seam = max(
      1.0 - smoothstep(gW * 0.45, gW * 1.35, eX),
      1.0 - smoothstep(gW * 0.45, gW * 1.35, eY)
    );
    let tone = wdHash(tId + vec2f(3.7, 9.1)) - 0.5;
    return vec3f(1.0 - seam, seam, tone);
  }
  if (pat < 2.5) {
    // Pattern 2: Clean metal / precast / ashlar cladding panel seams
    let pId = floor(gUv);
    let pf = fract(gUv);
    let eX = min(pf.x, 1.0 - pf.x) * sz.x;
    let eY = min(pf.y, 1.0 - pf.y) * sz.y;
    let gW = max(0.018, aa * 0.85);
    let seam = max(
      1.0 - smoothstep(gW * 0.35, gW * 1.45, eX),
      1.0 - smoothstep(gW * 0.35, gW * 1.45, eY)
    );
    let tone = wdHash(pId + vec2f(17.3, 5.9)) - 0.5;
    return vec3f(clamp(1.0 - seam * 0.90, 0.0, 1.0), seam, tone);
  }
  if (pat < 3.5) {
    // Pattern 3: Mechanical ventilation louver slats with vertical bay mullions
    let slats = fract(q.y / 0.22);
    let slatFade = 1.0 - smoothstep(45.0, 140.0, camDist);
    let louver = mix(0.5, smoothstep(0.08, 0.36, slats) * (1.0 - smoothstep(0.76, 0.98, slats)), slatFade);
    let vMull = 1.0 - smoothstep(0.035, 0.085, min(fract(gUv.x), 1.0 - fract(gUv.x)) * sz.x);
    let seam = max((1.0 - louver) * 0.85 * slatFade, vMull);
    return vec3f(clamp(louver * (1.0 - vMull * 0.4), 0.0, 1.0), seam, 0.0);
  }
  if (pat < 4.5) {
    // Pattern 4: Painted interior drywall (subtle board joint + soft roller stipple)
    let boardW = max(px, 1.2);
    let eBoard = min(fract(q.x / boardW), 1.0 - fract(q.x / boardW)) * boardW;
    let joint = (1.0 - smoothstep(0.0, 0.025, eBoard)) * 0.20;
    let stipple = wdNoise(q * 48.0) * 0.5 + wdNoise(q * 110.0) * 0.5;
    return vec3f(mix(0.5, stipple, 0.45) - joint * 0.2, joint, 0.0);
  }
  // Pattern 5: Board-formed architectural concrete (seams + tie-rod holes + formwork bands)
  let cId = floor(gUv);
  let cf = fract(gUv);
  let ceX = min(cf.x, 1.0 - cf.x) * sz.x;
  let ceY = min(cf.y, 1.0 - cf.y) * sz.y;
  let cgW = max(0.018, aa * 0.85);
  let cSeam = max(
    1.0 - smoothstep(cgW * 0.35, cgW * 1.45, ceX),
    1.0 - smoothstep(cgW * 0.35, cgW * 1.45, ceY)
  );
  let isWallC = 1.0 - smoothstep(0.55, 0.85, abs(vWdNrm.y));
  let tieFade = (1.0 - smoothstep(14.0, 44.0, camDist)) * isWallC;
  let bigPanel = step(1.2, sz.x) * step(1.2, sz.y);
  let hD = (abs(cf - vec2f(0.5)) - vec2f(0.28, 0.25)) * sz;
  let tieDot = (1.0 - smoothstep(0.018, 0.044, length(hD))) * tieFade * bigPanel * 0.58;
  let boards = (wdNoise(vec2f(q.x * 0.6, floor(q.y / 0.28) * 1.7)) - 0.5) * 0.14 * isWallC * tieFade;
  let cH = clamp(1.0 - max(cSeam * 0.88, tieDot) + boards, 0.0, 1.0);
  let cTone = (wdHash(cId + vec2f(17.3, 5.9)) - 0.5) + boards * 0.7;
  return vec3f(cH, max(cSeam, tieDot * 0.72), cTone);
}
`;

let neutral;
function neutralHeight() {
  if (!neutral) {
    neutral = new GPU.DataTexture(new Uint8Array([128,128,128,128]),1,1);
    neutral.magFilter = neutral.minFilter = GPU.LinearFilter;
    neutral.needsUpdate = true;
  }
  return TSL.texture(neutral);
}

export function wall(m, quality) {
  const { wgslFn, positionWorld, normalWorldGeometry, cameraPosition, materialReference,
    materialNormal, materialColor, materialRoughness, vec4 } = TSL;
  const plane = faceCoordinates(positionWorld,normalWorldGeometry);
  const packed = m.normalMap?.userData.surfaceNormal;
  const slot = packed ? 'normalMap' : m.bumpMap ? 'bumpMap' : m.map ? 'map' : null;
  const source = slot ? sample(m,slot,plane) : neutralHeight();
  const mode = packed ? 3 : m.bumpMap ? 2 : m.map ? 1 : 0;
  const params = ['grime','grain','bump','tile','parallax','texBump','cavity','brickBias',
    'baseY','horizVar','floorH','pattern','panelX','panelY','panelStrength'];
  const detail = wgslFn(shader)(plane, normalWorldGeometry, positionWorld, cameraPosition.sub(positionWorld),
    materialRoughness, live(quality), ...params.map(k => materialReference('userData.gpuWall.' + k,'float')),
    source, source, mode).toVar();
  project(m,detail.element(1).xy);
  const base = vec4(m.colorNode || materialColor);
  m.colorNode = vec4(base.rgb.mul(detail.element(0)),base.a);
  m.roughnessNode = detail.element(1).z;
  m.normalNode = (m.normalNode || materialNormal).add(inView(detail.element(2))).normalize();
}
