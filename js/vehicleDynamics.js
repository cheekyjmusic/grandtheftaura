// =============================================================================
// vehicleDynamics.js — Grand Theft Aura · REALISM UPDATE · VEHICLE DYNAMICS
//
// Pure math (no THREE, no Rapier). vehicles.js owns input, collisions, the Rapier body and all
// visuals; this module owns what a car actually *does* each frame:
//
//   * Engine        torque curve scaled to a real power figure, idle/launch/limiter behaviour,
//                   engine braking, shift torque-cut.
//   * Gearbox       gear ratios are derived from the game's existing per-gear speed caps
//                   (GEAR_CAPS_MPH), so the HUD's "MAX 66" still means exactly what it says:
//                   the limiter is reached at that speed in that gear.
//   * Tyres         one friction circle per axle driven by NORMALISED slip (slip ratio + slip
//                   angle), a Pacejka-style sin(C·atan(B·s)) curve that peaks and then falls to a
//                   lower sliding grip, tyre relaxation (forces build over a short distance, which
//                   is what makes turn-in feel weighty), surface/weather grip scaling.
//   * Weight        longitudinal transfer (squat/dive) and a lateral-load penalty on grip.
//   * Chassis       bicycle model: yaw inertia, front/rear axle forces, aero drag + downforce,
//                   rolling resistance, slope gravity. Understeer, oversteer, power-slides and
//                   handbrake turns all emerge from the model instead of being scripted.
//   * Aids          ABS and a gentle traction control (both on), speed-sensitive steering with
//                   progressive lock and a light counter-steer assist for keyboard drivers.
//
// The model integrates in fixed ~8 ms sub-steps so handling is identical at 30, 60 or 240 fps.
// All state lives in `v._dyn` (created lazily) in the vehicle's body frame:
//   +X = vehicle left, +Z = forward, yaw rate r > 0 turns left.
// =============================================================================

export const G_TIRE = 22.0;   // game-scale gravity used for tyre load (world gravity is 24)
export const G_SLOPE = 17.0;  // pull along slopes
const RHO = 1.2;
const SUB_DT = 1 / 125;
const MAX_SUBSTEPS = 8;
const RPM_IDLE = 900;
export const RPM_LIMIT = 7850;
export const RPM_MAX = 8000;

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const sgn = (x) => (x < 0 ? -1 : 1);

// ---- Engine torque shape (normalised, peak = 1 around 55% of the rev range) --------------------
export function torqueShape(rpm) {
  const x = clamp(rpm / RPM_MAX, 0, 1.05);
  const d = (x - 0.55) / 0.55;
  return clamp(1 - 0.78 * d * d, 0.30, 1);
}

// Peak torque so the *power* curve peaks at the requested figure
function peakTorqueForPower(powerW) {
  let best = 0;
  for (let rpm = 1500; rpm <= RPM_LIMIT; rpm += 100) {
    const w = rpm * Math.PI / 30;
    best = Math.max(best, torqueShape(rpm) * w);
  }
  return powerW / best;
}

// ---- Vehicle archetypes ------------------------------------------------------------------------
// m kg · fw front weight fraction · h cg height m · kW engine power · driveRear share of torque to the
// rear axle · cdA drag area · clA downforce area · crr rolling resistance · mu peak tyre grip ·
// muR rear/front grip ratio (<1 = more oversteer prone) · kp / ap peak slip ratio / slip angle (rad) ·
// lock max road-wheel angle · vS steering speed-sensitivity (m/s) · yawDamp extra yaw damping
const ARCHETYPES = {
  car: {
    m: 1580, fw: 0.52, h: 0.54, kW: 310, driveRear: 0.85, cdA: 0.60, clA: 0.18, crr: 0.012,
    mu: 1.48, muR: 1.08, kp: 0.16, ap: 0.18, lock: 0.44, vS: 22.0, yawDamp: 1.95, brake: 1.15, bias: 0.62, ig: 1.0, aid: 1
  },
  supercar: {
    m: 1480, fw: 0.46, h: 0.45, kW: 540, driveRear: 0.68, cdA: 0.58, clA: 0.75, crr: 0.011,
    mu: 1.68, muR: 1.08, kp: 0.15, ap: 0.16, lock: 0.45, vS: 25.0, yawDamp: 2.05, brake: 1.25, bias: 0.60, ig: 0.95, aid: 1
  },
  bus: {
    m: 11500, fw: 0.42, h: 1.15, kW: 440, driveRear: 1.0, cdA: 5.5, clA: 0, crr: 0.011,
    mu: 1.18, muR: 1.08, kp: 0.17, ap: 0.19, lock: 0.40, vS: 11.0, yawDamp: 2.0, brake: 0.95, bias: 0.55, ig: 1.15, aid: 1
  },
  semi: {
    m: 9500, fw: 0.45, h: 1.20, kW: 410, driveRear: 1.0, cdA: 6.2, clA: 0, crr: 0.011,
    mu: 1.22, muR: 1.08, kp: 0.17, ap: 0.19, lock: 0.40, vS: 11.0, yawDamp: 2.0, brake: 1.0, bias: 0.55, ig: 1.15, aid: 1
  },
  tank: {
    m: 19000, fw: 0.50, h: 1.2, kW: 620, driveRear: 1.0, cdA: 5.0, clA: 0, crr: 0.04,
    mu: 1.65, muR: 1.04, kp: 0.22, ap: 0.26, lock: 0.50, vS: 20.0, yawDamp: 5.0, brake: 1.1, bias: 0.5, ig: 1.5, aid: 1, tracked: true
  },
  moto: {
    m: 330, fw: 0.48, h: 0.60, kW: 135, driveRear: 1.0, cdA: 0.36, clA: 0, crr: 0.014,
    mu: 1.48, muR: 1.06, kp: 0.15, ap: 0.16, lock: 0.48, vS: 11.5, yawDamp: 1.1, brake: 1.15, bias: 0.55, ig: 0.85, aid: 0, moto: true
  }
};

export function archetypeFor(v) {
  if (v.isMotorcycle) return ARCHETYPES.moto;
  if (v.isTank) return ARCHETYPES.tank;
  if (v.isBus) return ARCHETYPES.bus;
  if (v.isSemiTruck || v.isTrailer) return ARCHETYPES.semi;
  if (v.isSupercar) return ARCHETYPES.supercar;
  return ARCHETYPES.car;
}

/**
 * Build (once per vehicle) the physical spec from the archetype + the *visual* geometry so that the
 * turning circle and yaw response always match the car the player sees.
 * @param geo {{halfZ:number, halfX:number, wheelR:number}}
 */
export function getSpec(v, geo) {
  const scale = v.carScale || 1;
  const specKey = geo.halfZ + '|' + geo.wheelR + '|' + scale;
  if (v._dynSpec && v._dynSpecKey === specKey) return v._dynSpec;
  const A = archetypeFor(v);
  const L = Math.max(1.4, geo.halfZ * 2);
  const a = L * (1 - A.fw);              // cg -> front axle
  const b = L - a;                       // cg -> rear axle
  const unscaledA = a / scale;
  const unscaledB = b / scale;
  const Tpeak = peakTorqueForPower(A.kW * 1000);
  const spec = {
    A, L, a, b, R: Math.max(0.2, geo.wheelR), track: Math.max(0.5, geo.halfX * 2),
    m: A.m, h: A.h * Math.max(1, (L / scale) / 2.8) ** 0.4,
    Iz: A.m * unscaledA * unscaledB * 1.15 * A.ig,
    Tpeak,
    Iw: 1.2 * (geo.wheelR / 0.38) ** 2 * (A.m / 1500) ** 0.5,
    ratios: null, ratioCaps: null, ratioScale: 0
  };
  v._dynSpec = spec;
  v._dynSpecKey = specKey;
  return spec;
}

/** Overall engine-to-wheel ratio per gear, derived from the gear speed caps (mph array). */
function ratiosFor(spec, capsMph, speedLimitScale) {
  if (spec.ratioScale === speedLimitScale && spec.ratioCaps?.length === capsMph.length) {
    let i = 0;
    while (i < capsMph.length && spec.ratioCaps[i] === capsMph[i]) i++;
    if (i === capsMph.length) return spec.ratios;
  }
  const wEngMax = RPM_LIMIT * Math.PI / 30;
  const out = new Array(capsMph.length).fill(0);
  for (let i = 0; i < capsMph.length; i++) {
    if (i === 1) continue; // neutral
    const capMps = Math.max(2, (capsMph[i] / 2.237) * speedLimitScale);
    const wWheel = capMps / spec.R;
    out[i] = (wEngMax / wWheel) * (i === 0 ? -1 : 1);
  }
  spec.ratios = out;
  spec.ratioCaps = capsMph.slice();
  spec.ratioScale = speedLimitScale;
  return out;
}

export function getDynState(v) {
  let d = v._dyn;
  if (!d) {
    d = v._dyn = {
      r: 0, wF: 0, wR: 0, fyF: 0, fyR: 0, axF: 0, ayF: 0,
      steerCmd: 0, brakeS: 0, throttleS: 0, lastGear: v.gearIndex, sinceShift: 1,
      lastSpeedOut: 0, tcCut: 0, absF: false, absR: false,
      // outputs
      slipF: 0, slipR: 0, kappaR: 0, kappaF: 0, rpm: RPM_IDLE, onLimiter: false,
      ax: 0, ay: 0, vx: 0, vy: 0, skid: 0, steerAngle: 0, wheelSpinF: 0, wheelSpinR: 0,
      lockedR: false, yawStep: 0, grounded: false
    };
  }
  return d;
}

export function resetDynState(v) {
  v._dyn = null;
}

// ---- Tyre -------------------------------------------------------------------------------------
const TC = 1.4;                     // curve shape: sin(C·atan(B·s)), peak exactly at s = 1
const TB = Math.tan(Math.PI / (2 * TC));
const _tf = { fx: 0, fy: 0 };
function tyre(kn, an, mu, fz) {
  const s = Math.hypot(kn, an);
  if (s < 1e-6 || fz <= 0) { _tf.fx = 0; _tf.fy = 0; return _tf; }
  const F = mu * fz * Math.sin(TC * Math.atan(TB * s));
  _tf.fx = F * kn / s;
  _tf.fy = -F * an / s;             // force opposes the slip
  return _tf;
}

/**
 * Advance one axle's spin implicitly (the tyre is a very stiff spring on wheel speed) and return forces.
 * Result left in `axleOut`.
 */
const axleOut = { w: 0, fx: 0, fy: 0, kappa: 0 };
const _fF = { w: 0, fx: 0, fy: 0, k: 0 };
const _fR = { w: 0, fx: 0, fy: 0, k: 0 };
function stepAxle(w, drive, brake, locked, vxw, an, mu, fz, I, R, kp, h, allowNeg) {
  const den = Math.max(Math.abs(vxw), 1.3);
  const wRoll = vxw / R;

  // Crawl-speed braking: the axle is simply held, and sliding friction fades smoothly to zero with speed.
  // (A wheel-speed state that is a few km/h off the road speed is numerically stiff and would chatter.)
  if ((brake > 0 || locked) && Math.abs(vxw) < 1.3 && drive * vxw <= 0.0001) {
    const t0 = tyre(0, an, mu, fz);
    axleOut.w = 0;
    axleOut.fy = t0.fy;
    axleOut.fx = -sgn(vxw) * mu * fz * 0.92 * clamp(Math.abs(vxw) / 0.35, 0, 1);
    axleOut.kappa = -clamp(vxw / 1.3, -1, 1);
    return axleOut;
  }

  let kappa = clamp((w * R - vxw) / den, -3, 3);
  let t = tyre(kappa / kp, an, mu, fz);
  const f0 = t.fx;
  // Secant tire stiffness stays positive past peak slip so wheel spin cannot explode
  const wDiff = Math.abs(w - wRoll);
  const dFdw = wDiff > 0.25
    ? (Math.abs(f0) * R) / wDiff
    : ((mu * fz * TC * TB) / kp) * ((R * R) / den);
  const denom = I + h * dFdw;
  // Road reaction can only pull the wheel *towards* rolling speed, never through it
  let wn = w + h * (-f0 * R) / denom;
  if ((w - wRoll) * (wn - wRoll) < 0) wn = wRoll;
  wn += h * drive / denom;
  if (brake > 0 && !locked) {
    const dw = h * brake / denom;
    if (Math.abs(wn) <= dw) wn = 0; else wn -= sgn(wn) * dw;
    // a brake cannot spin the wheel faster than the road is turning it
    if (Math.abs(wn * R) > Math.abs(vxw) + 0.5 && Math.abs(w) < Math.abs(wn)) wn = w;
  }
  if (locked) wn = 0;
  if (!allowNeg && wn < 0 && drive <= 0) wn = 0;
  // Keep driven wheel overspeed near peak slip so tires bite the road instead of blowing past peak grip
  const maxSpin = Math.max(Math.abs(vxw) * 1.18, 4.0);
  if (drive > 0 && !locked && wn * R > maxSpin) wn = maxSpin / R;
  if (drive < 0 && !locked && wn * R < -maxSpin) wn = -maxSpin / R;
  kappa = clamp((wn * R - vxw) / den, -3, 3);
  t = tyre(kappa / kp, an, mu, fz);
  axleOut.w = wn; axleOut.fx = t.fx; axleOut.fy = t.fy; axleOut.kappa = kappa;
  return axleOut;
}

/**
 * Main entry. Mutates v._dyn and returns it.
 *
 * @param v      vehicle record
 * @param spec   from getSpec()
 * @param inp    { throttle, brake, handbrake, steer(-1..1, + = left), gear, capsMph, speedScale,
 *                 engineOn, driveEnabled, powerMul, brakeMul, steerMul, gripMul, absOn, nitro }
 * @param env    { grounded, mu (surface 0..1), fwdSlope, sideSlope, slopeCos, inWater, rollRes }
 * @param vx0,vy0  body-frame velocity at start of frame (m/s) ; r0 extra yaw impulse folded in
 */
export function stepDynamics(v, spec, inp, env, vx0, vy0, dt) {
  // Discard excess time after stalls so each tyre solve stays stable.
  dt = Number.isFinite(dt) ? clamp(dt, 0, SUB_DT * MAX_SUBSTEPS) : 0;
  const d = getDynState(v);
  const A = spec.A;
  const { L, a, b, R, m, Iz } = spec;
  if (![vx0, vy0, d.r, d.wF, d.wR].every(Number.isFinite)) {
    resetDynState(v);
    return stepDynamics(v, spec, inp, env, 0, 0, dt);
  }
  const ratios = ratiosFor(spec, inp.capsMph, inp.speedScale || 1);

  let vx = vx0, vy = vy0;
  let r = d.r + (v.yawVel || 0);
  if (v.yawVel) v.yawVel = 0;

  // External speed edits (NPC hits, lamp posts ...) scale the longitudinal state
  const sameSign = (v.speed >= 0 && d.lastSpeedOut >= 0) || (v.speed <= 0 && d.lastSpeedOut <= 0);
  if (sameSign && Math.abs(v.speed - d.lastSpeedOut) > 0.35 && Math.abs(d.lastSpeedOut) > 0.5) {
    const k = clamp(v.speed / d.lastSpeedOut, 0, 1.5);
    vx *= k; d.wR *= k; d.wF *= k;
  }

  // Shift bookkeeping (torque cut + ramp-back)
  if (inp.gear !== d.lastGear) { d.sinceShift = 0; d.lastGear = inp.gear; }
  d.sinceShift += dt;

  const gear = inp.gear;
  const ratio = ratios[gear] || 0;
  const aRatio = Math.abs(ratio);
  const drivenRear = A.driveRear;
  const drivenFront = 1 - A.driveRear;
  const Ieng = 0.22;
  const ratioInertia = 0.25 * Ieng * ratio * ratio;
  const IR = 2 * spec.Iw + ratioInertia * drivenRear;
  const IF = 2 * spec.Iw + ratioInertia * drivenFront;

  // Pedals: smoothed so a keyboard feels like a foot, not a switch
  const thrTarget = inp.engineOn && inp.driveEnabled && !inp.brake ? inp.throttle : 0;
  d.throttleS += (thrTarget - d.throttleS) * Math.min(1, dt * (thrTarget > d.throttleS ? 9 : 14));
  d.brakeS += (inp.brake - d.brakeS) * Math.min(1, dt * (inp.brake > d.brakeS ? 13 : 18));

  // ---- Steering --------------------------------------------------------------------------------
  const vAbs = Math.abs(vx);
  const beta = Math.atan2(vy, Math.max(vAbs, 0.5)) * sgn(vx);      // body slip (+ = velocity left of nose)
  const slideFrac = clamp((Math.abs(beta) - 0.07) / 0.22, 0, 1);
  const lockMax = A.lock * inp.steerMul;
  const lock = lockMax / (1 + (vAbs / A.vS) ** 2) * (1 + 0.35 * slideFrac) * (inp.handbrake ? 1.25 : 1);
  {
    const want = inp.steer;
    const same = Math.sign(want) === Math.sign(d.steerCmd) && Math.abs(d.steerCmd) > 0.02;
    const rate = want === 0 ? 5.2 : same ? (vAbs > 20 ? 2.6 : 3.8) : 7.0;
    const diff = want - d.steerCmd;
    const step = rate * dt;
    d.steerCmd += Math.abs(diff) <= step ? diff : Math.sign(diff) * step;
  }
  let delta = d.steerCmd * lock;
  if (A.aid && env.grounded && vx > 5.5 && slideFrac > 0 && !inp.handbrake) {
    const assist = clamp(beta * 0.85, -lockMax * 0.55, lockMax * 0.55);
    delta += assist * (Math.abs(d.steerCmd) < 0.25 ? 1 : 0.45);
  }
  delta = clamp(delta, -lockMax * 1.02, lockMax * 1.02);
  d.steerAngle = delta;

  // ---- Environment -----------------------------------------------------------------------------
  const grounded = env.grounded && !env.inWater;
  const muBase = clamp(env.mu * inp.gripMul, 0.05, 1.6);
  const muF = A.mu * muBase;
  const muR = A.mu * A.muR * muBase * (inp.handbrake ? 0.58 : 1);
  const slopeCos = env.slopeCos;
  const rollRes = A.crr * (env.rollRes || 1);
  const sD = Math.sin(delta), cD = Math.cos(delta);

  // Power & brake capacity
  const powerMul = inp.powerMul;
  const Tmax = spec.Tpeak * powerMul;
  // Broad low/mid-range torque plateau for road cars, tapering before redline.
  const roadCar = A === ARCHETYPES.car || A === ARCHETYPES.supercar;
  const shiftFactor = smooth(0, 0.16, d.sinceShift) * 0.92 + 0.08;
  const brakeCap = inp.brakeMul * A.brake * m * (roadCar ? 15.0 : G_TIRE * 1.45) * R; // Road cars target roughly 1.2 g.

  const n = Math.min(MAX_SUBSTEPS, Math.max(1, Math.ceil(dt / SUB_DT)));
  const h = dt / n;
  const lagF = 1 - Math.exp(-h * (vAbs / 0.55 + 7));
  const lagR = 1 - Math.exp(-h * (vAbs / 0.50 + 7));
  const lowBlend = smooth(0.5, 3.2, vAbs);
  let yawAccum = 0;
  let axAvg = 0, ayAvg = 0;
  let slipFMax = 0, slipRMax = 0;
  let limiter = false;

  for (let i = 0; i < n; i++) {
    // -- loads
    const axL = d.axF;
    const dfTot = 0.5 * RHO * A.clA * vx * vx;
    let FzT = (m * G_TIRE * slopeCos + dfTot) * (grounded ? 1 : 0);
    let tr = (m * axL * spec.h) / L;
    let FzF = FzT * (b / L) - tr;
    let FzR = FzT * (a / L) + tr;
    const minF = FzT * 0.10;
    FzF = clamp(FzF, minF, FzT - minF);
    FzR = FzT - FzF;
    // lateral load transfer lowers total axle grip a little (load sensitivity)
    const latLoad = clamp(Math.abs(d.ayF) / (A.mu * G_TIRE), 0, 1.2);
    const gripK = 1 - 0.09 * latLoad;

    // -- engine / drivetrain
    let driveT = 0;           // total wheel torque (N·m) at the driven axle(s)
    const dw = drivenRear * d.wR + drivenFront * d.wF;
    let derived = Math.max(0, dw * sgn(ratio)) * aRatio * 30 / Math.PI;
    let rpmEff = derived;
    const thr = d.throttleS;
    if (gear === 1 || !inp.engineOn) {
      // neutral / dead: engine free-revs (or winds down), nothing reaches the wheels
      const tgt = !inp.engineOn ? 0 : RPM_IDLE + thr * (RPM_LIMIT - RPM_IDLE);
      d.rpm += (tgt - d.rpm) * Math.min(1, h * (thr > 0.01 ? 6.5 : 4.5));
      rpmEff = d.rpm;
    } else {
      // slipping clutch: launch rpm rises with the throttle, never below the wheel-driven rpm
      const launch = RPM_IDLE + thr * (roadCar && gear >= 2 ? 2000 : 1500);
      rpmEff = Math.max(derived, launch);
      let tq = Tmax * torqueShape(rpmEff) * thr;
      // lugging: very low revs cannot make full torque
      if (roadCar && gear >= 2) tq *= 1 + 0.32 * (1 - smooth(2600, 6500, rpmEff));
      tq *= 0.55 + 0.45 * smooth(700, 1900, rpmEff);
      if (derived >= RPM_LIMIT) { tq = 0; limiter = true; }
      else if (derived > RPM_LIMIT - 180) tq *= (RPM_LIMIT - derived) / 180;
      // engine braking when off throttle
      const ebDir = clamp(dw * sgn(ratio) * R / 2.0, 0, 1);
      const eb = -(0.05 + 0.20 * (rpmEff / RPM_MAX)) * Tmax * (1 - thr) * (inp.engineOn ? 1 : 0.35) * ebDir;
      tq += eb;
      tq *= shiftFactor;
      driveT = tq * ratio * 0.9;
      d.rpm += (Math.min(RPM_MAX, rpmEff) - d.rpm) * Math.min(1, h * 16);
    }

    // traction control: trim torque right past peak slip so driven wheels stay in peak grip
    const kDrive = drivenRear >= 0.5 ? d.kappaR : d.kappaF;
    let tcScale = 1;
    if (A.aid && grounded && driveT * sgn(vx || 1) > 0 && !inp.handbrake) {
      const over = kDrive * sgn(driveT) - A.kp * 1.05;
      if (over > 0) tcScale = clamp(1 - over * 5.0, 0.30, 1);
    }
    d.tcCut += ((1 - tcScale) - d.tcCut) * Math.min(1, h * 50);
    driveT *= 1 - d.tcCut;

    // -- brakes
    let brkF = 0, brkR = 0, lockedR = false;
    const bIn = d.brakeS;
    if (bIn > 0.001) {
      driveT = 0;
      brkF = bIn * brakeCap * A.bias;
      brkR = bIn * brakeCap * (1 - A.bias);
    }
    if (inp.handbrake) {
      lockedR = Math.abs(vx) > 0.5;
      brkR = Math.max(brkR, brakeCap * 2);
      brkF = Math.max(brkF, brakeCap * (Math.abs(inp.steer) < 0.1 ? 0.48 : 0.12));
    }
    // ABS: cap each axle's brake torque just under what the tyre can hold (from the live load), with a
    // gentle slip feedback on top. A smooth limiter instead of bang-bang release = no judder.
    if (inp.absOn && !inp.handbrake) {
      const capF = 0.97 * muF * gripK * FzF * R, capR = 0.97 * muR * gripK * FzR * R;
      brkF = Math.min(brkF, capF); brkR = Math.min(brkR, capR);
      if (d.kappaF < -A.kp * 1.35) brkF *= clamp(1 - (-d.kappaF - A.kp * 1.35) * 6, 0.2, 1);
      if (d.kappaR < -A.kp * 1.35) brkR *= clamp(1 - (-d.kappaR - A.kp * 1.35) * 6, 0.2, 1);
    }

    // -- tyre slip angles (bicycle model, signed for reverse)
    const vxe = Math.max(Math.abs(vx), 0.7);
    const sv = sgn(vx);
    const vyF = vy + a * r;
    const vyR = vy - b * r;
    const alF = Math.atan2(vyF, vxe) - delta * sv;
    const alR = Math.atan2(vyR, vxe);
    const anF = alF / A.ap, anR = alR / A.ap;

    // -- axle spin + forces (front first)
    const wRfront = d.wF, wRrear = d.wR;
    stepAxle(wRfront, driveT * drivenFront, brkF, false, vx, anF, muF * gripK, FzF, IF, R, A.kp, h, gear === 0 || vx < -1);
    const fF = _fF; fF.w = axleOut.w; fF.fx = axleOut.fx; fF.fy = axleOut.fy; fF.k = axleOut.kappa;
    stepAxle(wRrear, driveT * drivenRear, brkR, lockedR, vx, anR, muR * gripK, FzR, IR, R, A.kp, h, gear === 0 || vx < -1);
    const fR = _fR; fR.w = axleOut.w; fR.fx = axleOut.fx; fR.fy = axleOut.fy; fR.k = axleOut.kappa;
    d.wF = fF.w; d.wR = fR.w; d.kappaF = fF.k; d.kappaR = fR.k;
    if (!grounded) {
      // airborne wheels free-spin down
      d.wF *= 1 - 0.4 * h; d.wR *= 1 - 0.4 * h;
    }

    // tyre relaxation: lateral force builds over a short rolling distance
    d.fyF += (fF.fy - d.fyF) * lagF;
    d.fyR += (fR.fy - d.fyR) * lagR;
    const FyF = grounded ? d.fyF * lowBlend : 0, FyR = grounded ? d.fyR * lowBlend : 0;

    // -- body forces
    const drag = 0.5 * RHO * A.cdA * vx * Math.abs(vx);
    const roll = rollRes * m * G_TIRE * slopeCos * clamp(vx / 0.6, -1, 1) * (grounded ? 1 : 0);
    const FxB = fF.fx * cD - FyF * sD + fR.fx - drag - roll;
    const FyB = FyF * cD + fF.fx * sD + FyR;
    const Mz = a * (FyF * cD + fF.fx * sD) - b * FyR;

    let ax = FxB / m + G_SLOPE * env.fwdSlope * (grounded ? 1 : 0);
    // Taper the extra thrust near the final gear's speed limit.
    if (inp.nitro && grounded && gear >= 2 && thrTarget && !inp.handbrake) {
      const topSpeed = inp.capsMph[inp.capsMph.length - 1] / 2.237;
      ax += 13 * (1 - smooth(topSpeed * 0.88, topSpeed, vx));
    }
    let ay = FyB / m + G_SLOPE * env.sideSlope * (grounded ? 1 : 0);
    let rdot = Mz / Iz - r * A.yawDamp * (grounded ? 1 : 0.15) * (0.9 + 0.8 / (1 + vAbs * 0.25));

    // low-speed kinematic blend: parking-lot manoeuvres stay crisp and numerically calm
    if (lowBlend < 1 && grounded) {
      const k = (1 - lowBlend);
      const rKin = (vx * Math.tan(delta)) / L;
      rdot += (rKin - r) * 11 * k;
      ay += (b * rKin - vy) * 11 * k;
    }

    // tracked vehicles pivot: direct yaw demand
    if (A.tracked && grounded) {
      const rT = d.steerCmd * 0.95 * (1 - 0.6 * Math.min(1, vAbs / 14)) * (vx < -0.5 ? -1 : 1);
      rdot += (rT - r) * 4.0;
      ay += (-vy) * 6.0;
    }

    const vxn = vx + (ax + r * vy) * h;
    const vyn = vy + (ay - r * vx) * h;
    vx = vxn; vy = vyn;
    r = clamp(r + rdot * h, -3.5, 3.5);
    yawAccum += r * h;

    d.axF += (ax - d.axF) * Math.min(1, h * 9);
    d.ayF += ((r * vx) - d.ayF) * Math.min(1, h * 9);
    axAvg += ax / n; ayAvg += (r * vx) / n;
    slipFMax = Math.max(slipFMax, Math.hypot(fF.k / A.kp, anF));
    slipRMax = Math.max(slipRMax, Math.hypot(fR.k / A.kp, anR));
    d.lockedR = lockedR;
  }

  // Hold the car still when parked (static friction): tiny residual speeds are killed
  const parked = grounded && Math.abs(vx) < 0.45 && Math.abs(vy) < 0.45 && Math.abs(r) < 0.12
    && inp.throttle < 0.05
    && ((inp.brake > 0 || inp.handbrake) ? Math.abs(env.fwdSlope) < 0.34 : Math.abs(env.fwdSlope) < 0.14);
  if (parked) {
    vx *= Math.max(0, 1 - 10 * dt); vy *= Math.max(0, 1 - 10 * dt); r *= Math.max(0, 1 - 10 * dt);
    if (Math.abs(vx) < 0.05) vx = 0;
    if (Math.abs(vy) < 0.05) vy = 0;
    d.wF = vx / R; d.wR = vx / R;
  }

  d.vx = vx; d.vy = vy; d.r = r;
  d.yawStep = yawAccum;
  d.ax = axAvg; d.ay = ayAvg;
  d.slipF = slipFMax; d.slipR = slipRMax;
  d.onLimiter = limiter;
  const sk = Math.max(slipFMax - 1.05, slipRMax - 1.05, 0);
  d.skid = grounded ? sk : 0;
  d.wheelSpinF = d.wF; d.wheelSpinR = d.wR;
  d.lastSpeedOut = vx;
  d.grounded = grounded;
  return d;
}
