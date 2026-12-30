import { TSL } from '../gpu.js';
import { inView, live } from './shared.js';
import { skyRadianceNode } from '../gpuAtmosphere.js';

const shader = /* wgsl */ `fn biome(vGroundPosW: vec3f, vGroundNormW: vec3f, vGroundToCam: vec3f,
  vSplat: vec4f, vConcrete: f32, volcano: vec2f, roughnessFactor: f32,
  uWetness: f32, uPuddleLevel: f32, uRainIntensity: f32, uWeatherTime: f32, uSunDir: vec3f,
  uGrass: texture_2d<f32>, uGrassS: sampler,
  uDirt: texture_2d<f32>, uDirtS: sampler,
  uRock: texture_2d<f32>, uRockS: sampler,
  uSand: texture_2d<f32>, uSandS: sampler,
  uConcrete: texture_2d<f32>, uConcreteS: sampler,
  uGroundSlopes: texture_2d<f32>, uGroundSlopesS: sampler,
  uFracture: texture_2d<f32>, uFractureS: sampler,
  uStrataLUT: texture_2d<f32>, uStrataLUTS: sampler,
  uMacroDetail: texture_2d<f32>, uMacroDetailS: sampler) -> mat4x4f {
  let LUMA_W = vec3f(0.299, 0.587, 0.114);
  var rough = roughnessFactor;
  let wNormBase = normalize(vGroundNormW);
  let dpX = dpdx(vGroundPosW); let dpY = dpdy(vGroundPosW);
  let dx = dpX.xz; let dy = dpY.xz;
  let steepSlope = 1.0 - clamp(wNormBase.y, 0.0, 1.0);
  let camDist = length(vGroundToCam);
  let V_w = vGroundToCam / max(camDist, 0.001);
  let microFade = (1.0 - smoothstep(12.0, 52.0, camDist));
  var parallaxFade: f32 = (1.0 - smoothstep(6.0, 26.0, camDist));
  var antiTileAmt: f32 = (1.0 - smoothstep(24.0, 180.0, camDist));
  let macroFade = (1.0 - smoothstep(80.0, 950.0, camDist));
  let macroDetailFade = smoothstep(18.0, 90.0, camDist) * (1.0 - smoothstep(260.0, 980.0, camDist));

  // Multi-scale world noise (breaks up vertex transitions & distant tiling)
  let macroN = fbm2(vGroundPosW.xz * 0.011);
  let detailN = vnoise(vGroundPosW.xz * 0.065);
  let fineN = vnoise(vGroundPosW.xz * 0.24);
  // One continuous mask shared by all layers, including cliff axes.
  antiTileAmt *= .43 * smoothstep(.28, .72, macroN * .74 + detailN * .26);
  let coarseMip = max(dot(dx, dx), dot(dy, dy));
  let reliefFade = microFade * (1. - smoothstep(.012, .055, coarseMip));
  parallaxFade *= reliefFade;
  let edgeWarp = (detailN - 0.5) * 0.14 + (macroN - 0.5) * 0.08;

  let totalW = vSplat.x + vSplat.y + vSplat.z + vSplat.w + vConcrete + 0.0001;
  var wNormSplat: vec4f = max(vSplat / totalW, vec4f(0.0));
  var wConc: f32 = max(vConcrete / totalW, 0.0);

  // Organic break-up along vertex-based biome & road edges
  wNormSplat.y = max(wNormSplat.y, wNormSplat.x * smoothstep(0.56, 0.86, detailN) * 0.22);
  if (wConc > 0.02) { wConc = clamp(wConc + (detailN - 0.5) * 0.16, 0.0, 1.0); }

  // Per-pixel angle-of-repose rock exposure (~33-52 deg), warped by noise
  let dryHeightMask = smoothstep(0.6, 3.0, vGroundPosW.y);
  let cliffMask = smoothstep(0.14, 0.34, steepSlope + edgeWarp * 0.72)
                    * (1.0 - wConc) * dryHeightMask;
  wNormSplat.z = max(wNormSplat.z, cliffMask * 1.45);
  // Dusty dirt scree collar around cliff transitions
  let screeCollar = smoothstep(0.08, 0.18, steepSlope + (detailN - 0.5) * 0.07)
                    * (1.0 - cliffMask) * dryHeightMask;
  wNormSplat.y = max(wNormSplat.y, screeCollar * 0.75);
  let reSum = wNormSplat.x + wNormSplat.y + wNormSplat.z + wNormSplat.w + wConc + 0.0001;
  wNormSplat /= reSum;
  wConc /= reSum;

  // Lightweight 3-step view-angle parallax close up (flat/gentle surfaces)
  var parallaxXZ: vec2f = vec2f(0.0);
  if (parallaxFade > 0.02 && steepSlope < 0.45) {
    let viewSlopeXZ = V_w.xz / max(abs(V_w.y), 0.32);
    let maxP = min(uMicroDepth, 0.055) * parallaxFade * (1.0 - steepSlope * 0.8);
    let stepUV = viewSlopeXZ * (maxP / 3.0);
    var curUV: vec2f = vGroundPosW.xz;
    var layerH: f32 = 1.0;
    var prevH: f32 = groundHeight(uGroundSlopes,uGroundSlopesS,uFracture,uFractureS, curUV, dx, dy, wNormSplat, wConc);
    for (var stepIdx = 0; stepIdx < 3; stepIdx++) {
      layerH -= 0.333;
      curUV -= stepUV;
      let curH = groundHeight(uGroundSlopes,uGroundSlopesS,uFracture,uFractureS, curUV, dx, dy, wNormSplat, wConc);
      if (curH >= layerH) {
        let denom = max((curH - prevH) + 0.333, 0.001);
        curUV += stepUV * clamp((curH - layerH) / denom, 0.0, 1.0);
        break;
      }
      prevH = curH;
    }
    parallaxXZ = curUV - vGroundPosW.xz;
  }

  let shiftedPos = vec3f(vGroundPosW.x + parallaxXZ.x, vGroundPosW.y, vGroundPosW.z + parallaxXZ.y);
  let groundUV = shiftedPos.xz;

  // Weight-gated native full-res texture fetches
  var grassCol: vec3f = vec3f(0.0); var dirtCol: vec3f = vec3f(0.0); var rockCol: vec3f = vec3f(0.0); var sandCol: vec3f = vec3f(0.0); var concCol: vec3f = vec3f(0.0);
  var gDetail: vec3f = vec3f(.5); var dDetail: vec3f = vec3f(.5); var sDetail: vec3f = vec3f(.5); var cDetail: vec3f = vec3f(.5);
  var fracture: vec4f = vec4f(0., 0., 0., .5);
  if (wNormSplat.x > 0.015) {
    grassCol = sampleAntiTile(uGrass, uGrassS, groundUV * uGrassScale, dx * uGrassScale, dy * uGrassScale, antiTileAmt);
    if (reliefFade > .01) { gDetail = groundRelief(uGroundSlopes,uGroundSlopesS, groundUV, dx, dy, uGrassScale, vec2f(0,0)); }
    // Crisp underfoot blade & clump micro-contrast
    grassCol *= mix(0.86, 1.12, vnoise(groundUV * 2.15) * microFade + 0.5 * (1.0 - microFade));
  }
  if (wNormSplat.y > 0.015) {
    dirtCol = sampleAntiTile(uDirt, uDirtS, groundUV * uDirtScale, dx * uDirtScale, dy * uDirtScale, antiTileAmt);
    if (reliefFade > .01) { dDetail = groundRelief(uGroundSlopes,uGroundSlopesS, groundUV, dx, dy, uDirtScale, vec2f(1,0)); }
    // Fine pebble/soil grit break-up
    dirtCol *= mix(0.84, 1.14, vnoise(groundUV * 2.85) * microFade + 0.5 * (1.0 - microFade));
  }
  if (wNormSplat.z > 0.015) {
    let axes = stoneWeights(wNormBase);
    var scale: f32 = uRockScale.x;
    rockCol = sampleTriplanarRock(uRock,uRockS, shiftedPos * scale, dpX * scale, dpY * scale, axes, antiTileAmt);
    // Broad scree still reads from a distance. Fracture depth replaces
    // the third albedo octave on close slopes.
    scale *= .34;
    let rBroad = sampleTriplanarRock(uRock,uRockS, shiftedPos * scale, dpX * scale, dpY * scale, axes, 0.);
    rockCol *= .91 + .64 * dot(rBroad, LUMA_W);
    if (microFade > .01) { fracture = stoneRelief(uFracture,uFractureS, shiftedPos * .235, dpX * .235, dpY * .235, axes); }
  }
  if (wNormSplat.w > 0.015) {
    sandCol = sampleAntiTile(uSand, uSandS, groundUV * uSandScale, dx * uSandScale, dy * uSandScale, antiTileAmt);
    if (reliefFade > .01) { sDetail = groundRelief(uGroundSlopes,uGroundSlopesS, groundUV, dx, dy, uSandScale, vec2f(0,1)); }
    sandCol *= mix(0.90, 1.10, fineN);
  }
  if (wConc > 0.015) {
    concCol = sampleAntiTile(uConcrete, uConcreteS, groundUV * uConcreteScale, dx * uConcreteScale, dy * uConcreteScale, antiTileAmt)
            * mix(0.86, 1.08, detailN);
    if (reliefFade > .01) { cDetail = groundRelief(uGroundSlopes,uGroundSlopesS, groundUV, dx, dy, uConcreteScale, vec2f(1,1)); }
  }

  // Clumpy golden dry chaparral mixed with olive scrub (live sun direction)
  let sunXZ = normalize(uSunDir.xz + vec2f(1e-5));
  let xzDir = normalize(wNormBase.xz + vec2f(0.,1e-5));
  let sunDotXZ = dot(xzDir, sunXZ);
  let sunFacing = clamp(sunDotXZ * 0.5 + 0.5, 0.0, 1.0) * smoothstep(0.02, 0.16, steepSlope);
  let dryPatch = smoothstep(0.32, 0.78, macroN * 0.65 + detailN * 0.35 + sunFacing * 0.35);
  let dryGrassTint = mix(vec3f(0.74, 0.80, 0.66), vec3f(1.12, 0.99, 0.70), dryPatch * 0.78);
  grassCol *= dryGrassTint;

  // Sedimentary rock strata (1D LUT + triplanar warp) + shaded moss/lichen + sunlit crests
  let strataNoise = macroN * 0.55 + fbm2(vGroundPosW.xy * 0.020) * 0.30 + detailN * 0.15;
  let beds = vGroundPosW.y * 0.095 + strataNoise * 0.42 + dot(vGroundPosW.xz, vec2f(.004,-.002));
  let strataU = fract(beds);
  let bedding = 6.283185 * (beds * 9.0 + detailN * .38);
  let ledge = (1.0 - smoothstep(.6, 2.8, fwidth(bedding))) * cliffMask;
  let strataSample = textureSample(uStrataLUT, uStrataLUTS, vec2f(strataU, 0.5));
  var strataTint: vec3f = strataSample.rgb * 1.40;
  let streak = fbm2(vec2f((vGroundPosW.x + vGroundPosW.z) * 0.075, vGroundPosW.y * 0.022));
  strataTint *= 1.0 - ledge * 0.32 * pow(0.5 + 0.5*cos(bedding), 6.0);
  strataTint *= mix(0.76, 1.08, smoothstep(0.28, 0.76, streak));
  let rockMask = clamp(cliffMask + wNormSplat.z * 0.55, 0.0, 1.0);
  rockCol *= mix(vec3f(1.0), strataTint, rockMask * 0.92);
  let shadeFace = smoothstep(-0.05, 0.45, -sunDotXZ) * smoothstep(0.30, 0.78, macroN);
  let mossCol = vec3f(0.34, 0.42, 0.25);
  rockCol = mix(rockCol, mossCol * (0.7 + 0.5 * dot(rockCol, LUMA_W)), shadeFace * rockMask * 0.24 * (1.0 - smoothstep(0.42, 0.70, steepSlope)));
  rockCol *= mix(vec3f(1.0), vec3f(1.08, 1.02, 0.92), sunFacing * rockMask * 0.24 * smoothstep(.02,.3,uSunDir.y));
  let redBasin = smoothstep(415.,670.,vGroundPosW.x) * (1.-smoothstep(-960.,-690.,vGroundPosW.z));
  let sandstone = smoothstep(.30,.57, sin(beds*1.7) + .37*cos(beds*5.3));
  rockCol *= mix(vec3f(1.),mix(vec3f(1.65,.69,.38),vec3f(1.8,1.18,.78),sandstone),redBasin);
  let dStrataY = (strataSample.a * 2.0 - 1.0) * 0.72 + ledge * .34 * sin(bedding);

  // Relief interrupts the biome boundaries and deepens puddles in joints.
  let hG = dot(grassCol, LUMA_W) * .92 + (gDetail.b - .5) * reliefFade * .45;
  let hD = dot(dirtCol,  LUMA_W) * .88 + (dDetail.b - .5) * reliefFade * .54;
  let hR = dot(rockCol,  LUMA_W) * 1.22 + (fracture.a - .5) * microFade * .78;
  let hS = dot(sandCol,  LUMA_W) * .82 + (sDetail.b - .5) * reliefFade * .22;
  let hC = dot(concCol,  LUMA_W) * .72 + (cDetail.b - .5) * reliefFade * .17;

  let blendDepth = 0.28;
  let mG = select(-10.,(wNormSplat.x + hG * 0.72),wNormSplat.x > 0.015);
  let mD = select(-10.,(wNormSplat.y + hD * 0.78),wNormSplat.y > 0.015);
  let mR = select(-10.,(wNormSplat.z + hR * 0.90),wNormSplat.z > 0.015);
  let mS = select(-10.,(wNormSplat.w + hS * 0.68),wNormSplat.w > 0.015);
  let mC = select(-10.,(wConc        + hC * 0.58),wConc        > 0.015);
  let maxM = max(max(max(mG, mD), max(mR, mS)), mC);
  var bG: f32 = max(mG - (maxM - blendDepth), 0.0);
  var bD: f32 = max(mD - (maxM - blendDepth), 0.0);
  var bR: f32 = max(mR - (maxM - blendDepth), 0.0);
  var bS: f32 = max(mS - (maxM - blendDepth), 0.0);
  var bC: f32 = max(mC - (maxM - blendDepth), 0.0);
  let bSum = bG + bD + bR + bS + bC + 0.0001;
  bG /= bSum; bD /= bSum; bR /= bSum; bS /= bSum; bC /= bSum;

  // Counter the double tint of the scree photograph and the biome
  // vertex colors without losing the lit strata or alpine snow tint.
  rockCol = rockCol * 1.42 + vec3f(.041, .038, .034);
  var blendedGround: vec3f = grassCol * bG + dirtCol * bD + rockCol * bR + sandCol * bS + concCol * bC;
  // Let the distant grass texture converge with the meadow card albedo.
  // Far grass: a flat turf layer wherever tufts can grow, at any distance.
  // It takes over as the real blades thin out, so meadows never vanish.
  let turfCover = max(bG, smoothstep(0.07, 0.63, wNormSplat.x)) * smoothstep(-0.08, 0.3, vGroundPosW.y);
  let meadowFade = turfCover * smoothstep(36.0, 130.0, camDist);
  let turf = mix(vec3f(0.052, 0.108, 0.022), vec3f(0.102, 0.146, 0.034), smoothstep(0.25, 0.75, macroN));
  // Painted clumps keep far hills grassy. Each octave fades before it can shimmer.
  let px = max(length(dx), length(dy));
  let tuft = (vnoise(vGroundPosW.xz * 0.9) - 0.5) * (1.0 - smoothstep(0.4, 1.4, px));
  let clump = (vnoise(vGroundPosW.xz * 0.28) - 0.5) * (1.0 - smoothstep(1.2, 4.5, px));
  let stand = (vnoise(vGroundPosW.xz * 0.075) - 0.5) * (1.0 - smoothstep(5.0, 16.0, px));
  blendedGround = mix(blendedGround, turf * (1.0 + tuft * 0.6 + clump * 0.5 + stand * 0.4), meadowFade * 0.86);
  // Multi-scale broad patch tonal break-up across hillsides
  blendedGround *= mix(0.84, 1.13, macroN) * mix(0.93, 1.07, detailN);

  // Darken contact seam slightly where rock cuts into grass/dirt/sand
  let secondM = max(max(mG, mD), max(mS, mC));
  let rockContactAO = 1.0 - smoothstep(0.0, 0.20, abs(mR - secondM)) * 0.14 * rockMask * step(0.05, bG + bD + bS);
  blendedGround *= rockContactAO;

  let hCenter = hG * bG + hD * bD + hR * bR + hS * bS + hC * bC;

  // Dual-scale macro rock/ridge normal & broad crevice AO beyond 18 m
  var macroGradW: vec3f = vec3f(0.0);
  if (macroDetailFade > 0.01) {
    let md = textureSampleGrad(uMacroDetail, uMacroDetailS, vGroundPosW.xz * 0.024,dx*.024,dy*.024);
    let mg = (md.rg * 2.0 - vec2f(1.)) * (1.25 * macroDetailFade);
    macroGradW = vec3f(mg.x, 0.0, mg.y);
    macroGradW -= wNormBase * dot(macroGradW, wNormBase);
    blendedGround *= mix(1.0, mix(0.76, 1.10, md.a), macroDetailFade * 0.65);
  }

  // Material-aware rain soaking (moderate darkening)
  let rainSoak = uWetness * (1.0 - steepSlope * 0.35);
  let wetDarken = bG * 0.86 + bD * 0.56 + bR * 0.60 + bS * 0.54 + bC * 0.58;
  blendedGround *= mix(1.0, wetDarken, rainSoak);

  // Standing puddles pool strictly on flat, low, non-grass surfaces during rain/puddle state
  let rainPuddle = smoothstep(0.92, 0.98, wNormBase.y) * (1.0 - smoothstep(0.24, 0.58, hCenter))
                   * uPuddleLevel * clamp(bC + bR * 0.8 + bD * 0.6 + bS * 0.35, 0.0, 1.0);
  blendedGround *= mix(1.0, 0.80, rainPuddle);

  // A single filtered gradient per visible layer replaces three or four
  // full height evaluations. Blend by the final height-tested coverage.
  let layerDetail = (gDetail - vec3f(.5)) * bG + (dDetail - vec3f(.5)) * bD
                   + (sDetail - vec3f(.5)) * bS + (cDetail - vec3f(.5)) * bC;
  var microGradW: vec3f = vec3f(layerDetail.r, 0., layerDetail.g) * 1.85 * reliefFade
                  + fracture.xyz * (.93 * bR * microFade);
  microGradW -= wNormBase * dot(microGradW, wNormBase);
  let soil = (bD + .63*bC + .16*bG) * (1.0 - smoothstep(7.0, 30.0, camDist));
  let soilUV = groundUV * .34 + vec2f(fineN, detailN) * .46;
  let soilDx = dpdx(soilUV); let soilDy = dpdy(soilUV);
  var fissureGrad: vec3f = vec3f(0.0);
  if (soil > 0.015) {
    let crack = textureSampleGrad(uMacroDetail, uMacroDetailS, soilUV, soilDx, soilDy).b;
    let cx = textureSampleGrad(uMacroDetail, uMacroDetailS, soilUV, soilDx, soilDy, vec2i(1,0)).b;
    let cz = textureSampleGrad(uMacroDetail, uMacroDetailS, soilUV, soilDx, soilDy, vec2i(0,1)).b;
    let strength = soil * smoothstep(0.15, 0.66, fineN);
    blendedGround *= 1.0 - 0.62 * crack * strength;
    fissureGrad = vec3f(crack-cx, 0.0, crack-cz) * strength * 0.55;
    fissureGrad -= wNormBase * dot(fissureGrad, wNormBase);
  }

  // Subtle wind-blown ripples on flat sandy beaches & dunes
  if (bS > 0.15 && microFade > 0.02) {
    let ripPhase = dot(groundUV, vec2f(0.86, 0.50)) * 5.2 + macroN * 4.5 + fineN * 0.9;
    let ripD = cos(ripPhase) * 0.22 * bS * microFade * smoothstep(0.80, 0.98, wNormBase.y);
    microGradW += vec3f(0.86, 0.0, 0.50) * ripD;
    blendedGround *= mix(1.0, 0.95 + 0.09 * (sin(ripPhase) * 0.5 + 0.5), bS * microFade);
  }

  // Micro-cavity AO + distant strata ledge darkening
  let cavityAO = mix(1.0, mix(0.68, 1.08, clamp(hCenter, 0.0, 1.0)), microFade * 0.90);
  blendedGround *= cavityAO * mix(1.0, mix(0.82, 1.06, dot(strataTint, LUMA_W)), cliffMask * macroFade);

  // Tight shoreline wetness strictly at the waterline (keeps y >= 0.14 plateaus dry & matte)
  let shoreWetMask = (1.0 - smoothstep(0.03, 0.14, vGroundPosW.y)) * smoothstep(-1.2, -0.02, vGroundPosW.y);
  var wetSurface: f32 = shoreWetMask * clamp(bS + bD * 0.75 + bR * 0.45, 0.0, 1.0);
  wetSurface *= 1.0 - redBasin;
  blendedGround *= mix(1.0, 0.64, wetSurface);
  // Light sandstone dust catches the sun even on the darker rock texture.
  blendedGround += redBasin * (1.-wConc) * (.65+.6*macroN+.26*detailN)
    * mix(vec3f(.26,.235,.17),vec3f(.22,.155,.112)*(.6+sandstone),cliffMask);
  let jointShade = mix(.26, 1., smoothstep(.055, .49, fracture.a));
  blendedGround *= mix(1., jointShade * (.60 + .8 * fracture.a), bR * microFade);

  // Preserve rich original biome vertex-color contrast (no sqrt washout)
  let ventDist = distance(vGroundPosW.xz, volcano);
  let basalt = 1.0 - smoothstep(48.0, 195.0, ventDist + 26.0 * macroN);
  let base = blendedGround * (1.0 - 0.72 * basalt);
  let lava = 1.0 - smoothstep(14.0, 18.0, ventDist + 3.0 * fineN);
  let emission = lava * vec3f(2.8, 0.32, 0.012) * (0.35 + 1.7 * detailN + fineN);
  let baseMatRough = bG * .94 + bD * .92 + bR * .82 + bS * .91 + bC * .80;
  let ridgeRoughOffset = -layerDetail.b * .37 * reliefFade + (.5 - fracture.a) * .55 * bR * microFade;
  let distRoughLift = smoothstep(45.0, 260.0, camDist) * 0.06;
  let dryRough = clamp(max(rough, .92) * baseMatRough + ridgeRoughOffset + distRoughLift, .58, 1.);
  let wetRough = bG * .76 + bD * .61 + bR * .40 + bS * .54 + bC * .43 + ridgeRoughOffset * .38;
  let wetAmt = clamp(max(wetSurface * 0.85, rainSoak), 0.0, 1.0);
  rough = mix(dryRough, wetRough, wetAmt);
  if (rainPuddle > 0.02) {
    rough = mix(rough, 0.12, rainPuddle * 0.85);
  }
  let strata = vec3f(0., dStrataY * cliffMask * .78 * macroFade, 0.);
  let grad = microGradW + macroGradW + strata - wNormBase * dot(strata,wNormBase) + fissureGrad;
  var n = normalize(wNormBase - grad);
  if (rainPuddle > .02) {
    n = normalize(mix(n,vec3f(0.,1.,0.),rainPuddle*.85));
    if (uRainIntensity > .02 && camDist < 42.) {
      let puddleFade = (1.-smoothstep(8.,42.,camDist)) * uRainIntensity;
      let ripple = wetTerrainRipples(vGroundPosW.xz, uWeatherTime) * (.14*puddleFade);
      n = normalize(mix(n,normalize(vec3f(ripple.x,1.,ripple.y)),rainPuddle*.88));
    }
  }
  let spec = mix(.38 + .36*(bR+bC), 1., clamp(rainPuddle+wetAmt*.7,0.,1.));
  return mat4x4f(vec4f(base,rough),vec4f(n,rainPuddle),vec4f(emission,spec),vec4f(wetAmt));
}

fn stoneWeights(n: vec3f) -> vec3f {
  var w: vec3f = n*n;
  w = max(w*w - vec3f(.022), vec3f(0.));
  return w / (w.x + w.y + w.z);
}
fn stoneRelief(uFracture: texture_2d<f32>, uFractureS: sampler, p: vec3f, dx: vec3f, dy: vec3f, w: vec3f) -> vec4f {
  var r: vec4f = vec4f(0.);
  var t: vec3f;
  if (w.x > 0.) {
    t = textureSampleGrad(uFracture, uFractureS, p.zy, dx.zy, dy.zy).rgb;
    r += vec4f(0., t.g * 2. - 1., t.r * 2. - 1., t.b) * w.x;
  }
  if (w.y > 0.) {
    t = textureSampleGrad(uFracture, uFractureS, p.xz, dx.xz, dy.xz).rgb;
    r += vec4f(t.r * 2. - 1., 0., t.g * 2. - 1., t.b) * w.y;
  }
  if (w.z > 0.) {
    t = textureSampleGrad(uFracture, uFractureS, p.xy, dx.xy, dy.xy).rgb;
    r += vec4f(t.rg * 2. - vec2f(1.), 0., t.b) * w.z;
  }
  return r;
}
fn hash21(src: vec2f) -> f32 {
  var p = fract(src * vec2f(123.34, 456.21));
  p += vec2f(dot(p, p + vec2f(45.32)));
  return fract(p.x * p.y);
}

fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  var f: vec2f = fract(p);
  f = f * f * (vec2f(3.0) - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2f(1.0, 0.0)), f.x),
    mix(hash21(i + vec2f(0.0, 1.0)), hash21(i + vec2f(1.0, 1.0)), f.x),
    f.y
  );
}

fn fbm2(p: vec2f) -> f32 {
  return vnoise(p) * 0.65 + vnoise(p * 2.13 + vec2f(11.7, 5.3)) * 0.35;
}

fn sampleAntiTile(tex: texture_2d<f32>, texS: sampler, uv: vec2f, dx: vec2f, dy: vec2f, antiAmt: f32) -> vec3f {
  let colA = textureSampleGrad(tex, texS, uv, dx, dy).rgb;
  if (antiAmt <= 0.04) { return colA; }
  let rot = mat2x2f(0.80, -0.60, 0.60, 0.80);
  let colB = textureSampleGrad(tex, texS, rot * uv * .29 + vec2f(.37, .71), rot * dx * .29, rot * dy * .29).rgb;
  return mix(colA, colB, antiAmt);
}

fn sampleTriplanarRock(uRock: texture_2d<f32>, uRockS: sampler, p: vec3f, dx: vec3f, dy: vec3f, w: vec3f, antiAmt: f32) -> vec3f {
  var col: vec3f = vec3f(0.0);
  if (w.x > 0.) { col += sampleAntiTile(uRock, uRockS, p.zy, dx.zy, dy.zy, antiAmt) * w.x; }
  if (w.y > 0.) { col += sampleAntiTile(uRock, uRockS, p.xz, dx.xz, dy.xz, antiAmt) * w.y; }
  if (w.z > 0.) { col += sampleAntiTile(uRock, uRockS, p.xy, dx.xy, dy.xy, antiAmt) * w.z; }
  return col;
}

// Ground tiles have 16 wrapped guard texels on each side. Take
// derivatives before fract() and branches to keep mip selection stable.
fn groundRelief(uGroundSlopes: texture_2d<f32>, uGroundSlopesS: sampler, p: vec2f, dx: vec2f, dy: vec2f, scale: vec2f, cell: vec2f) -> vec3f {
  let uv = cell * .5 + (vec2f(16.) + 480. * fract(p * scale)) / 1024.;
  let s = scale * (480. / 1024.);
  return textureSampleGrad(uGroundSlopes, uGroundSlopesS, uv, dx * s, dy * s).rgb;
}

// Parallax is limited to shallow slopes, so a horizontal projection
// suffices here. Reuse the same heights that produce the normals.
fn groundHeight(uGroundSlopes: texture_2d<f32>, uGroundSlopesS: sampler, uFracture: texture_2d<f32>, uFractureS: sampler, p: vec2f, dx: vec2f, dy: vec2f, w: vec4f, concrete: f32) -> f32 {
  var h: f32 = .5;
  if (w.x > .02) { h += (groundRelief(uGroundSlopes, uGroundSlopesS, p, dx, dy, uGrassScale, vec2f(0,0)).b - .5) * w.x; }
  if (w.y > .02) { h += (groundRelief(uGroundSlopes, uGroundSlopesS, p, dx, dy, uDirtScale, vec2f(1,0)).b - .5) * w.y; }
  if (w.z > .02) { h += (textureSampleGrad(uFracture, uFractureS, p * .235, dx * .235, dy * .235).b - .5) * w.z; }
  if (w.w > .02) { h += (groundRelief(uGroundSlopes, uGroundSlopesS, p, dx, dy, uSandScale, vec2f(0,1)).b - .5) * w.w * .45; }
  if (concrete > .02) { h += (groundRelief(uGroundSlopes, uGroundSlopesS, p, dx, dy, uConcreteScale, vec2f(1,1)).b - .5) * concrete * .28; }
  return h;
}

fn wetTerrainRipples(xz: vec2f, t: f32) -> vec2f {
  var grad: vec2f = vec2f(0.0);
  for (var i = 0; i < 2; i++) {
    let fi = f32(i);
    let uv = xz * (1.85 + fi * 0.65) + vec2f(fi * 17.3, fi * 29.1);
    let cell = floor(uv);
    let f = fract(uv) - vec2f(0.5);
    let rnd = fract(sin(dot(cell, vec2f(12.9898, 78.233))) * 43758.5453);
    let phase = fract(t * (1.35 + rnd * 0.45) + rnd * 7.0);
    let center = (vec2f(rnd, fract(rnd * 7.13)) - vec2f(0.5)) * 0.52;
    let d = f - center;
    let dist = length(d);
    let radius = phase * 0.44;
    let ring = exp(-abs(dist - radius) * 28.0) * sin((dist - radius) * 52.0);
    let fade = (1.0 - phase) * smoothstep(0.0, 0.08, phase);
    grad += normalize(d + vec2f(1e-4)) * ring * fade;
  }
  return grad;
}

const uGrassScale = vec2f(.12);
const uDirtScale = vec2f(.10);
const uRockScale = vec2f(.055);
const uSandScale = vec2f(.14);
const uConcreteScale = vec2f(.08);
const uMicroDepth = .065;
`;

export function blendTerrain(m, maps, weather, air, volcano) {
  const { texture, wgslFn, cameraPosition, positionWorld, normalWorldGeometry,
    materialRoughness, attribute, vec2, mix } = TSL;
  const toEye = cameraPosition.sub(positionWorld);
  const surface = wgslFn(shader)(positionWorld, normalWorldGeometry, toEye,
    attribute('terrainSplat', 'vec4'), attribute('terrainConcrete', 'float'),
    vec2(volcano.x, volcano.z), materialRoughness, live(weather.uWetness),
    live(weather.uPuddleLevel), live(weather.uRainIntensity), live(weather.uTime),
    live(weather.uSunDir), ...maps.flatMap(map => {
      const t = texture(map);
      return [t, t]; // wgslFn requests separate texture and sampler bindings.
    })).toVar();
  const color = surface.element(0);
  const normal = surface.element(1);
  const emission = surface.element(2);
  const puddle = normal.w;
  const wet = surface.element(3).x;
  m.colorNode = color.rgb;
  m.normalNode = inView(normal.xyz);
  m.roughnessNode = color.w;
  m.emissiveNode = emission.rgb;
  const setup = m.setupLightingModel;
  m.setupLightingModel = function(builder) {
    const model = setup.call(this, builder);
    const indirect = model.indirect;
    model.indirect = function(b) {
      indirect.call(this, b);
      const light = b.context.reflectedLight;
      light.directSpecular.mulAssign(emission.w);
      light.indirectSpecular.mulAssign(mix(.34, .89, puddle.add(wet.mul(.8)).saturate()));
      // A select would evaluate the full sky model even on dry ground.
      TSL.If(puddle.greaterThan(.04), () => {
        const view = toEye.normalize();
        const fresnel = view.dot(normal.xyz).saturate().oneMinus().pow(4.5);
        const sky = skyRadianceNode(view.negate().reflect(normal.xyz));
        const gain = live(air.uAirDay).mul(.55).add(.2).mul(fresnel.mul(.2).add(.04));
        light.indirectSpecular.addAssign(sky.mul(gain).mul(puddle));
      });
    };
    return model;
  };
}
