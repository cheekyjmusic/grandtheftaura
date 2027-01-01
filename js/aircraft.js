import { skimJet } from './water/jetWake.js';
import { getWaterHeightAt, addWaterBurst } from './water.js';
import { hitTree, blastTrees, updateTreeDamage } from './worldObjects/treeDamage.js';
import { querySolidBoxes, removeSolidBox } from './worldkit.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { rigFighter } from './fighterRig.js';
import { frontierModel } from './redrockModels.js';
import { PAD, addSiteSolid, buildSites, clearSites, nearbyLift, rideLift } from './redrockSites.js';
import { createPlume } from './particles.js';
import { isInSpace } from './orbitalView.js';
import { atomicPulse, moonBarrier } from './space.js';
import { registerJet, lunarFlight, moonBusy, onMoon, resetMoonBase, useLunarSuit, byLocker, wearingSuit } from './moonBase.js';
import { blastWindows, hitWindow } from './glass.js';
import * as THREE from 'three';
import * as Physics from './physics.js';
import PLAN, { LOS_AURA_DZ } from './worldPlan.js';
import { AIRFIELD, AO, aura, collidesHorizontally, computeSupportFloor, flashEdge, gameState, hooks, inputState, keys, meteorDrop, npcs, player, pushFeed, terrainH, worldBoxes } from './state.js';

function getRapierCtx() {
  const R = Physics.RAPIER || globalThis.RAPIER;
  const world = Physics.world || (typeof Physics.getWorld === 'function' ? Physics.getWorld() : null);
  return (R && world) ? { R, world } : null;
}

function getAircraftColliders() {
  const cols = [];
  for (const ac of aircraftFleet) {
    if (ac && ac._rapierCol) cols.push(ac._rapierCol);
  }
  return cols;
}

function syncAircraftRapierBody(ac, pos, q, alive) {
  if (!ac) return;
  const ctx = getRapierCtx();
  if (!ctx) return;
  const { R, world } = ctx;

  if (!alive) {
    removeAircraftRapierBody(ac);
    return;
  }

  const sp = ac.specs;
  const rot = { x: q.x, y: q.y, z: q.z, w: q.w };
  if (!ac._rapierRb) {
    const rb = world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased()
        .setTranslation(pos.x, pos.y, pos.z)
        .setRotation(rot)
    );
    const col = world.createCollider(
      R.ColliderDesc.cuboid(sp.halfSpan * 0.72, sp.halfHeight, sp.halfLength * 0.85)
        .setFriction(0.5)
        .setRestitution(0.05),
      rb
    );
    ac._rapierRb = rb;
    ac._rapierCol = col;
  } else if (typeof ac._rapierRb.setNextKinematicTranslation === 'function') {
    ac._rapierRb.setNextKinematicTranslation({ x: pos.x, y: pos.y, z: pos.z });
    ac._rapierRb.setNextKinematicRotation(rot);
  } else {
    ac._rapierRb.setTranslation({ x: pos.x, y: pos.y, z: pos.z }, true);
    ac._rapierRb.setRotation(rot, true);
  }
}

function removeAircraftRapierBody(ac) {
  if (!ac || !ac._rapierRb) return;
  const ctx = getRapierCtx();
  if (ctx) {
    try { ctx.world.removeRigidBody(ac._rapierRb); } catch (_) {}
  }
  ac._rapierRb = null;
  ac._rapierCol = null;
}
import { camera, canvas, fxFlashLight, invalidateShadows, scene, worldRoot, makeMat } from './engine.js';
import { sfx } from './audio.js';
import { spawnParticles } from './items.js';
import { createNeonSign } from './world.js';
import { damageNpc, hurtCop } from './npcs.js';
import { enhancePerFrame, fpRoot, stepSimulation } from './player.js';

export { AIRFIELD };
const JET_KMH_FACTOR = 3.6;            
const JET_MAX_SPEED_NORMAL = 500 / JET_KMH_FACTOR;
const JET_AB_SPEED_NORMAL = 700 / JET_KMH_FACTOR;
const JET_MAX_SPEED_GOLD = 1000 / JET_KMH_FACTOR;
const JET_AB_SPEED_GOLD = 1300 / JET_KMH_FACTOR;
const SOUND_SPEED = 343; // m/s, approximate sea-level conditions
export function supersonicBlend(jet) {
  return jet.type === 'jet' ? THREE.MathUtils.smoothstep(jet.speed, SOUND_SPEED - 10, SOUND_SPEED + 8) : 0;
}
const JET_WARP_DISTANCE = 140;          
const JET_WARP_DURATION = 0.48;
const GEAR = 1.6, STALL = 32, ROTATE = 28;
let MAX_SPEED = JET_MAX_SPEED_NORMAL, AFTERBURNER_SPEED = JET_AB_SPEED_NORMAL;
const BOEING_GEAR = 2.6;
const LAX_AIRPORT = { x: 490, z: 465 + LOS_AURA_DZ, yaw: 0, minX: 180, maxX: 504, minZ: 415 + LOS_AURA_DZ, maxZ: 715 + LOS_AURA_DZ };
const AIRSPACE_MARGIN = 80;
const AIRSPACE = Object.freeze({
  minX: PLAN.EXTENT.minX + AIRSPACE_MARGIN,
  maxX: PLAN.EXTENT.maxX - AIRSPACE_MARGIN,
  minZ: PLAN.EXTENT.minZ + AIRSPACE_MARGIN,
  maxZ: PLAN.EXTENT.maxZ - AIRSPACE_MARGIN,
  centerX: (PLAN.EXTENT.minX + PLAN.EXTENT.maxX) / 2,
  centerZ: (PLAN.EXTENT.minZ + PLAN.EXTENT.maxZ) / 2,
  ceiling: 1100,
  jetCeiling: 2400   // well above SPACE_ALTITUDE in orbitalView.js
});
const Z_FORWARD = new THREE.Vector3(0, 0, 1), X_LEFT = new THREE.Vector3(1, 0, 0), Y_UP = new THREE.Vector3(0, 1, 0);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const AIRCRAFT_SPECS = {
  kestrel: {
    id:'kestrel', name:'KESTREL HELICOPTER', gearHeight:1.6,
    camDist:17, camHeight:5.3, cockpitOffset:[0,.48,4.5],
    halfSpan:1.45, halfLength:5.7, halfHeight:1.12, boardRadius:5.8,
    maxSpeed:62, afterburnerSpeed:62, hasWeapons:false, canStall:false, stallSpeed:0
  },
  jet: {
    id: 'jet',
    name: 'STRIKE JET',
    gearHeight: GEAR,
    stallSpeed: STALL,
    rotateSpeed: ROTATE,
    maxSpeed: MAX_SPEED,
    afterburnerSpeed: AFTERBURNER_SPEED,
    absMaxSpeed: 390,
    accelRate: 54,
    abAccelRate: 87,
    stallPitchDrop: 0.24,
    stallSinkRate: 18,
    pitchAuthority: 1.1,
    rollAuthority: 1.85,
    yawAuthority: 0.8,
    camDist: 15,
    camHeight: 5.0,
    cockpitOffset: [0, 1.17, 2.48],
    halfSpan: 2.5,
    halfLength: 7,
    halfHeight: 1.3,
    boardRadius: 7,
    hasWeapons: true,
    canStall: true,
    boostLabel: 'AB'
  },
  boeing: {
    id: 'boeing',
    name: 'BOEING AIRLINER',
    gearHeight: BOEING_GEAR,
    stallSpeed: 11,
    rotateSpeed: 22,
    maxSpeed: 92,
    afterburnerSpeed: 122,
    absMaxSpeed: 145,
    accelRate: 24,
    abAccelRate: 36,
    stallPitchDrop: 0.14,
    stallSinkRate: 4.2,
    pitchAuthority: 0.85,
    rollAuthority: 1.3,
    yawAuthority: 0.65,
    camDist: 25,
    camHeight: 7.5,
    cockpitOffset: [0, 2.05, 9.6],
    halfSpan: 5.2,
    halfLength: 16,
    halfHeight: 2.2,
    boardRadius: 10.5,
    hasWeapons: false,
    canStall: true,
    boostLabel: 'TOGA'
  }
};

const _vForward = new THREE.Vector3();
const _vLeft = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vCamPos = new THREE.Vector3();
const _vPassengerPos = new THREE.Vector3();
const _vCamFwd = new THREE.Vector3();
const _vCamUp = new THREE.Vector3();
const _vCamOffset = new THREE.Vector3();
const _vHudFwd = new THREE.Vector3();
const _vMapFwd = new THREE.Vector3();
const _vBombMove = new THREE.Vector3();
const _vBombDir = new THREE.Vector3();
const _vBombImpact = new THREE.Vector3();
const _vOrigin = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _vStart = new THREE.Vector3();
const _vEnd = new THREE.Vector3();
const _vHitPos = new THREE.Vector3();
const _vCrashOffset = new THREE.Vector3();
const _q0 = new THREE.Quaternion();
const _e0 = new THREE.Euler();

let initialized = false;
let bunker = null;
let updateSites = null;
let jet = null;
let boeing = null;
let activeAircraft = null;
const aircraftFleet = [];
let flameTextures = [];
let flameAspect = 2.05;
let lastFlameSwap = -1;
let chute = null;
let chuteActive = false;
let ejectFreefall = null;
let jetPassenger = false;
let passengerFlight = null;
let netSyncTimer = 0;
let previousAhHint = null;
const nukeWaves = [];
let flameTexturesBlue = [];
let goldJetActive = false;
let goldJetPressCount = 0;
let goldJetLastPressMs = 0;
let goldWarpLastElapsed = null;
let goldWarpFovTimer = 0;
let goldWarpBaseFov = null;
let goldWarpLastFovSet = null;
const goldWarpEffects = [];

function getJetSpeedCaps() {
  return goldJetActive
    ? { maxSpeed: JET_MAX_SPEED_GOLD, afterburnerSpeed: JET_AB_SPEED_GOLD }
    : { maxSpeed: JET_MAX_SPEED_NORMAL, afterburnerSpeed: JET_AB_SPEED_NORMAL };
}

function syncJetSpeedCaps() {
  const caps = getJetSpeedCaps();
  MAX_SPEED = caps.maxSpeed;
  AFTERBURNER_SPEED = caps.afterburnerSpeed;
  if (typeof jetState !== 'undefined' && jetState && jetState.type === 'jet' && jetState.specs) {
    jetState.specs.maxSpeed = caps.maxSpeed;
    jetState.specs.afterburnerSpeed = caps.afterburnerSpeed;
  }
  if (typeof activeAircraft !== 'undefined' && activeAircraft && activeAircraft.id === 'jet' && activeAircraft.specs) {
    activeAircraft.specs.maxSpeed = caps.maxSpeed;
    activeAircraft.specs.afterburnerSpeed = caps.afterburnerSpeed;
  }
  if (typeof aircraftFleet !== 'undefined' && Array.isArray(aircraftFleet)) {
    for (const ac of aircraftFleet) {
      if (ac && ac.id === 'jet' && ac.specs) {
        ac.specs.maxSpeed = caps.maxSpeed;
        ac.specs.afterburnerSpeed = caps.afterburnerSpeed;
      }
    }
  }
}

function disposeGoldWarpItem(item) {
  if (!item) return;
  if (item.group && item.group.parent) item.group.parent.remove(item.group);
  for (const r of item.resources) {
    if (r && typeof r.dispose === 'function') r.dispose();
  }
}

function disposeGoldWarpEffects() {
  while (goldWarpEffects.length) {
    disposeGoldWarpItem(goldWarpEffects.pop());
  }
  goldWarpFovTimer = 0;
  goldWarpBaseFov = null;
  goldWarpLastFovSet = null;
  goldWarpLastElapsed = null;
}

function spawnGoldWarpEffects(startPos, endPos, q, fwd) {
  if (typeof scene === 'undefined' || !scene || typeof THREE === 'undefined') return;
  const group = new THREE.Group();
  const resources = [];
  const mats = [];

  const depGeo = new THREE.TorusGeometry(2.6, 0.22, 10, 32);
  const depMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const depRing = new THREE.Mesh(depGeo, depMat);
  depRing.position.copy(startPos);
  depRing.quaternion.copy(q);
  group.add(depRing);
  resources.push(depGeo, depMat);
  mats.push(depMat);

  const arrGeo = new THREE.TorusGeometry(3.2, 0.18, 10, 32);
  const arrMat = new THREE.MeshBasicMaterial({
    color: 0xfff099,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const arrRing = new THREE.Mesh(arrGeo, arrMat);
  arrRing.position.copy(endPos);
  arrRing.quaternion.copy(q);
  group.add(arrRing);
  resources.push(arrGeo, arrMat);
  mats.push(arrMat);

  const span = Math.max(1, startPos.distanceTo(endPos));
  const mid = startPos.clone().lerp(endPos, 0.5);
  const beamGeo = new THREE.CylinderGeometry(0.18, 1.35, span, 14, 1, true);
  beamGeo.rotateX(Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.45,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.copy(mid);
  beam.quaternion.copy(q);
  group.add(beam);
  resources.push(beamGeo, beamMat);
  mats.push(beamMat);

  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  const streakGeo = new THREE.CylinderGeometry(0.06, 0.06, span * 0.72, 6, 1, true);
  streakGeo.rotateX(Math.PI / 2);
  const streakMat = new THREE.MeshBasicMaterial({
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.75,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
  resources.push(streakGeo, streakMat);
  mats.push(streakMat);
  for (let i = 0; i < 10; i++) {
    const ang = (i / 10) * Math.PI * 2 + Math.random() * 0.3;
    const rad = 2.6 + (i % 3) * 1.4;
    const off = (Math.random() - 0.5) * 0.25;
    const sPos = mid.clone()
      .addScaledVector(right, Math.cos(ang) * rad)
      .addScaledVector(up, Math.sin(ang) * rad)
      .addScaledVector(fwd, off * span);
    const st = new THREE.Mesh(streakGeo, streakMat);
    st.position.copy(sPos);
    st.quaternion.copy(q);
    group.add(st);
  }

  scene.add(group);
  goldWarpEffects.push({
    group,
    depRing,
    arrRing,
    beam,
    mats,
    baseOpacities: mats.map((m) => m.opacity),
    age: 0,
    dur: JET_WARP_DURATION,
    resources
  });
}

function updateGoldWarpEffects(elapsed) {
  if (typeof elapsed !== 'number' || Number.isNaN(elapsed)) return;
  const dt = goldWarpLastElapsed === null
    ? 0.016
    : Math.max(0, Math.min(0.1, elapsed - goldWarpLastElapsed));
  goldWarpLastElapsed = elapsed;

  for (let i = goldWarpEffects.length - 1; i >= 0; i--) {
    const fx = goldWarpEffects[i];
    fx.age += dt;
    const t = fx.age / fx.dur;
    if (t >= 1) {
      disposeGoldWarpItem(fx);
      goldWarpEffects.splice(i, 1);
      continue;
    }
    const ease = 1 - Math.pow(1 - t, 3);
    fx.depRing.scale.setScalar(1 + ease * 4.5);
    fx.arrRing.scale.setScalar(0.8 + ease * 3.8);
    fx.beam.scale.set(1 - ease * 0.65, 1 - ease * 0.65, 1);
    const fade = 1 - ease;
    for (let m = 0; m < fx.mats.length; m++) {
      fx.mats[m].opacity = fx.baseOpacities[m] * fade;
    }
  }

  if (goldWarpFovTimer > 0) {
    goldWarpFovTimer = Math.max(0, goldWarpFovTimer - dt);
    if (typeof camera !== 'undefined' && camera && camera.isPerspectiveCamera && goldWarpBaseFov !== null) {
      const externallyMoved = goldWarpLastFovSet !== null && Math.abs(camera.fov - goldWarpLastFovSet) > 0.25;
      if (externallyMoved) {
        goldWarpFovTimer = 0;
        goldWarpBaseFov = null;
        goldWarpLastFovSet = null;
      } else {
        const k = goldWarpFovTimer / JET_WARP_DURATION;
        const target = goldWarpBaseFov + 18 * k * k;
        camera.fov = target;
        camera.updateProjectionMatrix();
        goldWarpLastFovSet = goldWarpFovTimer > 0 ? target : null;
        if (goldWarpFovTimer === 0) goldWarpBaseFov = null;
      }
    }
  }
}

function triggerGoldWarpLunge() {
  syncJetSpeedCaps();
  if (typeof jetState === 'undefined' || !jetState || jetState.type !== 'jet' || jetState.dead) return;
  const startPos = jetState.pos.clone();
  const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(jetState.q).normalize();
  const dist = JET_WARP_DISTANCE;
  const gearH = (jetState.specs && jetState.specs.gearHeight) || GEAR;

  const endPos = startPos.clone().addScaledVector(fwd, dist);
  if (typeof groundHeight === 'function') {
    const endFloor = groundHeight(endPos.x, endPos.z) + gearH;
    if (endPos.y < endFloor) {
      endPos.y = endFloor + (jetState.ground ? 0 : 12);
    }
    if (!jetState.ground) {
      for (const frac of [0.25, 0.5, 0.75]) {
        const sx = startPos.x + fwd.x * dist * frac;
        const sz = startPos.z + fwd.z * dist * frac;
        const sy = startPos.y + fwd.y * dist * frac;
        const midFloor = groundHeight(sx, sz) + gearH + 2;
        if (sy < midFloor) endPos.y = Math.max(endPos.y, midFloor + 10);
      }
    }
  }

  jetState.pos.copy(endPos);
  if (typeof groundHeight === 'function') {
    jetState.agl = Math.max(0, jetState.pos.y - gearH - groundHeight(jetState.pos.x, jetState.pos.z));
  }
  const caps = getJetSpeedCaps();
  const lungeSpeed = jetState.afterburner ? caps.afterburnerSpeed : caps.maxSpeed;
  jetState.throttle = 1;
  jetState.speed = Math.max(jetState.speed || 0, lungeSpeed);

  if (typeof activeAircraft !== 'undefined' && activeAircraft && activeAircraft.id === 'jet') {
    activeAircraft.pos.copy(jetState.pos);
    activeAircraft.q.copy(jetState.q);
  }
  if (typeof jet !== 'undefined' && jet) {
    jet.position.copy(jetState.pos);
    jet.quaternion.copy(jetState.q);
  }

  spawnGoldWarpEffects(startPos, endPos, jetState.q, fwd);

  if (typeof camera !== 'undefined' && camera && camera.isPerspectiveCamera) {
    if (goldWarpBaseFov === null) goldWarpBaseFov = camera.fov;
    goldWarpFovTimer = JET_WARP_DURATION;
    const kick = Math.min(108, goldWarpBaseFov + 18);
    camera.fov = kick;
    camera.updateProjectionMatrix();
    goldWarpLastFovSet = kick;
  }
}
const GOLD_JET_PRESSES = 2;           
const GOLD_JET_WINDOW_MS = 650;
let goldEnvMap = null;
let solidWhiteTex = null;
const procTextures = [];
function trackProcTex(tex) { procTextures.push(tex); return tex; }
let goldFlash = null;

const NUKE_WAVE_POOL_SIZE = 3;
const nukeWavePool = [];
let nukeWaveCursor = 0;
let nukeFlashEl = null;
let nukeFlashOpacity = 0;
let nukeFlashTime = 0;
let nukeFlashLife = 2.2;
let nukeLightToken = -1;
let nukeLightPeak = 2800;
let nukeShakePower = 0;
let nukeShakeTime = 0;
let nukeShakeLife = 0;
let nukeShakeActive = false;

const missiles = [];
let missileSeq = 0;
const remoteMissiles = new Map();

// The pilot sends steering corrections with player state. Remote visuals never
// perform a second hit test or steer a missile using the viewer's controls.
hooks.missileRows = () => missiles.map(m => [m.seq,...m.pos.toArray(),...m.dir.toArray(),m.speed]);
hooks.syncMissiles = (id, rows) => {
  if (!initialized || !Array.isArray(rows)) return;
  const active = new Set();
  for (const row of rows.slice(0, MAX_MISSILES)) {
    if (!Array.isArray(row) || row.length !== 8 || !row.every(Number.isFinite)) continue;
    const [seq,x,y,z,dx,dy,dz,speed] = row;
    const key = id + ':' + seq;
    active.add(key);
    let m = remoteMissiles.get(key);
    if (!m) {
      m = { id, mesh:makeMissileMesh(), velocity:new THREE.Vector3() };
      remoteMissiles.set(key,m);
      scene.add(m.mesh);
    }
    m.age = 0;
    m.mesh.position.set(x,y,z);
    m.velocity.set(dx,dy,dz).normalize();
    m.mesh.quaternion.setFromUnitVectors(Z_FORWARD,m.velocity);
    m.velocity.multiplyScalar(speed);
  }
  for (const [key,m] of remoteMissiles) {
    if (m.id === id && !active.has(key)) {
      m.mesh.removeFromParent();
      remoteMissiles.delete(key);
    }
  }
};
hooks.remoteMissileImpact = ({by,seq,x,y,z}) => {
  if (![seq,x,y,z].every(Number.isFinite)) return;
  const key = by + ':' + seq;
  remoteMissiles.get(key)?.mesh.removeFromParent();
  remoteMissiles.delete(key);
  detonateMissile(new THREE.Vector3(x,y,z));
};

function missileImpact(m, pos) {
  hooks.mpWorldEvent({t:'missile_impact',seq:m.seq,x:pos.x,y:pos.y,z:pos.z});
  detonateMissile(pos);
}

const MAX_MISSILES = 24;
let missileCooldown = 0;
let missileSide = 1;
let guided = null, missilePress = null;
const HOLD_MS = 350;
const course = new THREE.Vector3(), seeker = new THREE.Vector3();

function steerMissile(m, dt) {
  const axis = (a,b) => Number(!!keysJet[a]) - Number(!!keysJet[b]);
  const turn = axis('KeyD','KeyA') + axis('ArrowRight','ArrowLeft') + jetState.sx * 2;
  const climb = axis('KeyW','KeyS') + axis('ArrowUp','ArrowDown') + jetState.sy * 2;
  const yaw = Math.atan2(m.dir.x,m.dir.z) - clamp(turn,-1,1)*dt*2.4;
  const pitch = clamp(Math.asin(m.dir.y) + clamp(climb,-1,1)*dt*2,-1.53,1.53);
  m.dir.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
  m.lock = null;
  if (Math.abs(turn)+Math.abs(climb) < 0.08) {
    let best = 0.982;
    for (const list of [AO.cars, AO.cops]) {
      for (const t of list) {
        if (t.hp <= 0 || t.spawned === false) continue;
        seeker.set(t.x,(t.y ?? groundHeight(t.x,t.z))+1.1,t.z).sub(m.pos);
        if (seeker.lengthSq() > 550 ** 2) continue;
        const score = seeker.normalize().dot(m.dir);
        if (score > best) {
          best = score;
          m.lock = t;
          course.copy(seeker);
        }
      }
    }
    if (m.lock) m.dir.lerp(course,1-Math.exp(-24*dt)).normalize();
  }
  m.mesh.quaternion.setFromUnitVectors(Z_FORWARD,m.dir);
}

function autopilot() {
  const j = jetState;
  j.rollRate = j.pitchRate = j.yawRate = j.sink = 0;
  j.throttle = 64 / j.specs.maxSpeed;
  j.speed = clamp(j.speed,48,72);
  course.copy(Z_FORWARD).applyQuaternion(j.q);
  course.y = 0;
  course.normalize();
  let clearance = 0;
  for (let d = 0; d <= 144; d += 12) {
    const h = groundHeight(j.pos.x + course.x*d, j.pos.z + course.z*d);
    clearance = Math.max(clearance,h + 50 - j.pos.y);
  }
  const obstacle = rayHit(j.pos,course,150);
  const climb = obstacle < 150 ? 1.12 : clamp(clearance/55,0,0.72);
  j.q.setFromEuler(_e0.set(-climb,Math.atan2(course.x,course.z),0,'YXZ'));
}
let sharedMissileBodyGeo = null;
let sharedMissileConeGeo = null;
let sharedMissileExhaustGeo = null;
let sharedMissileBodyMat = null;
let sharedMissileConeMat = null;
let sharedMissileExhaustMat = null;
const _vMissileMove = new THREE.Vector3();
const _vMissileImpact = new THREE.Vector3();
const _vMissileOffset = new THREE.Vector3();
const _vLookTarget = new THREE.Vector3();

const SMOKE_POOL_SIZE = 96;
let smokeMesh = null;
let smokeCursor = 0;
let smokeActiveCount = 0;
let smokeEmitTimer = 0;
let smokeNozzleSide = 1;
const smokePx = new Float32Array(SMOKE_POOL_SIZE);
const smokePy = new Float32Array(SMOKE_POOL_SIZE);
const smokePz = new Float32Array(SMOKE_POOL_SIZE);
const smokeVx = new Float32Array(SMOKE_POOL_SIZE);
const smokeVy = new Float32Array(SMOKE_POOL_SIZE);
const smokeVz = new Float32Array(SMOKE_POOL_SIZE);
const smokeAge = new Float32Array(SMOKE_POOL_SIZE);
const smokeLife = new Float32Array(SMOKE_POOL_SIZE);
const smokeSize = new Float32Array(SMOKE_POOL_SIZE);
const smokeRx = new Float32Array(SMOKE_POOL_SIZE);
const smokeRy = new Float32Array(SMOKE_POOL_SIZE);
const smokeSpin = new Float32Array(SMOKE_POOL_SIZE);
const _smokeM4 = new THREE.Matrix4();
const _smokePos = new THREE.Vector3();
const _smokeScale = new THREE.Vector3();
const _smokeQuat = new THREE.Quaternion();
const _smokeEuler = new THREE.Euler();
const _smokeOffset = new THREE.Vector3();
const _smokeZero = new THREE.Matrix4().makeScale(0, 0, 0);

const hudEls = {};
const hudCache = {
  hdg: '',
  thr: '', ab: -1, abText: '', hull: '', nuke: '', nukeVis: true,
  warn: '', warnOp: -1
};

let explosionTex = null;
let explosionAspect = 1;
let sharedDebrisGeo = null;
let sharedFlameGeo = null;
let sharedBombBodyGeo = null;
let sharedBombConeGeo = null;
let sharedBombMat = null;
let debrisMats = null;

const TRACER_POOL_SIZE = 10;
const tracerPool = [];
let tracerCursor = 0;
let tracerMat = null;

const activeTimeouts = new Set();
const windowListeners = [];

function scheduleTimeout(fn, ms) {
  const id = setTimeout(() => {
    activeTimeouts.delete(id);
    fn();
  }, ms);
  activeTimeouts.add(id);
  return id;
}

function clearAllScheduledTimeouts() {
  for (const id of activeTimeouts) clearTimeout(id);
  activeTimeouts.clear();
}

function bindWindowEvent(type, handler, options) {
  window.addEventListener(type, handler, options);
  windowListeners.push({ type, handler, options });
}

const textureLoader = new THREE.TextureLoader();
let metalScratchTex = null;

function getMetalScratchTex() {
  if (!metalScratchTex) {
    metalScratchTex = textureLoader.load('assets/textures/metal.png');
    metalScratchTex.wrapS = THREE.RepeatWrapping;
    metalScratchTex.wrapT = THREE.RepeatWrapping;
    metalScratchTex.repeat.set(4, 4);
  }
  return metalScratchTex;
}

const jetState = {
  type: 'jet',
  specs: AIRCRAFT_SPECS.jet,
  flying: false, pos: new THREE.Vector3(AIRFIELD.spawnX, AIRFIELD.y + GEAR, AIRFIELD.rz),
  q: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0)),
  speed: 0, throttle: 0, afterburner: false, sink: 0, ground: true, gp: 0,
  hull: 100, nukes: 4, sx: 0, sy: 0, pitchRate: 0, rollRate: 0, yawRate: 0,
  inverted: false, cameraMode: 0, cameraQ: new THREE.Quaternion(), gunTimer: 0,
  nukeCooldown: 0, muzzle: 0, dead: 0, warningTimer: 0, tipShown: false,
  warning: '', agl: 0, verticalSpeed: 0, au: null,
  crashCamTimer: 0, crashPos: new THREE.Vector3()
};
const keysJet = {};
const bombs = [];
const effects = [];
const debris = [];
const beaconMeshes = [];

const isUiBlocked = () => !!(gameState.weaponWheelOpen || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen);

function clearJetKeys() {
  missilePress = null;
  for (const k in keysJet) keysJet[k] = false;
}

function onAirstrip(x,z) {
  return x>=AIRFIELD.hangerX0 && x<=AIRFIELD.rx1 &&
    Math.abs(z-AIRFIELD.rz)<=(x<AIRFIELD.rx0 ? 22 : AIRFIELD.rh);
}

function isWaterSurface(x, z) {
  if (onAirstrip(x,z)) return false;
  if (x >= LAX_AIRPORT.minX && x <= LAX_AIRPORT.maxX && z >= LAX_AIRPORT.minZ && z <= LAX_AIRPORT.maxZ) return false;
  if (z > 208 && z < 380 && x >= -260 && x <= 500) return true;
  const th = terrainH(x, z);
  return Number.isFinite(th) && th <= 0.05;
}

function groundHeight(x, z, refY = null) {
  if(Math.abs(x-PAD.x)<12.5 && Math.abs(z-PAD.z)<12.5)return .22;
  if (onAirstrip(x,z)) return AIRFIELD.y+.2;
  if (x >= LAX_AIRPORT.minX && x <= LAX_AIRPORT.maxX && z >= LAX_AIRPORT.minZ && z <= LAX_AIRPORT.maxZ) return 0.24;

  const th = terrainH(x, z);
  const baseGround = Number.isFinite(th) ? Math.max(0.1, th) : 0.1;

  if (typeof Physics.raycastGround === 'function') {
    const probeStart = Number.isFinite(refY) ? Math.max(refY + 2.0, baseGround + 2.0) : (baseGround + 6.0);
    const maxDist = Math.max(8.0, probeStart - baseGround + 2.0);
    const excludeCol = activeAircraft && activeAircraft._rapierCol ? activeAircraft._rapierCol : null;
    const hit = Physics.raycastGround(x, probeStart, z, maxDist, excludeCol);
    if (hit && hit.normal && hit.normal.y > 0.45 && Number.isFinite(hit.distance)) {
      const hitY = probeStart - hit.distance;
      if (hitY >= baseGround - 0.15) return hitY;
    }
  }
  return baseGround;
}

function material(color, options = {}) {
  return new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.85 }, options));
}

function basic(color, options = {}) {
  return new THREE.MeshBasicMaterial(Object.assign({ color }, options));
}

function box(parent, mat, x, y, z, w, h, d) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function addInstancedBoxes(parent, mat, items) {
  if (!items.length) return null;
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const inst = new THREE.InstancedMesh(geo, mat, items.length);
  inst.frustumCulled = false;
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const q = new THREE.Quaternion();
  for (let i = 0; i < items.length; i++) {
    const [x, y, z, w, h, d] = items[i];
    pos.set(x, y, z);
    scale.set(w, h, d);
    m.compose(pos, q, scale);
    inst.setMatrixAt(i, m);
  }
  inst.instanceMatrix.needsUpdate = true;
  parent.add(inst);
  return inst;
}

function getSolidWhiteTex() {
  if (!solidWhiteTex) {
    solidWhiteTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    solidWhiteTex.needsUpdate = true;
  }
  return solidWhiteTex;
}

function makeEnvFace(topHex, midHex, botHex, sunX, sunY) {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, S);
  g.addColorStop(0.0, topHex);
  g.addColorStop(0.38, midHex);
  g.addColorStop(0.49, '#fff9e6');
  g.addColorStop(0.52, '#a3acb6');
  g.addColorStop(0.62, '#5a6068');
  g.addColorStop(1.0, botHex);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  for (let i = 0; i < 6; i++) {
    ctx.beginPath();
    ctx.ellipse((i * 53 + 20) % S, 64 + (i % 3) * 20, 48 + (i % 2) * 22, 10, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  if (sunX !== null) {
    const sx = (sunX / 64) * S, sy = (sunY / 64) * S;
    const sg = ctx.createRadialGradient(sx, sy, 4, sx, sy, 76);
    sg.addColorStop(0, 'rgba(255,254,244,1)');
    sg.addColorStop(0.28, 'rgba(255,232,165,0.72)');
    sg.addColorStop(1, 'rgba(255,222,125,0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, 0, S, S);
  }
  return c;
}

function getGoldEnvMap() {
  if (goldEnvMap) return goldEnvMap;
  const px = makeEnvFace('#1e4ea8', '#a8d8fa', '#282d34', 42, 20);
  const nx = makeEnvFace('#1e4ea8', '#a8d8fa', '#282d34', null, null);
  const py = makeEnvFace('#154296', '#4c90ec', '#cfe9fc', 32, 32);
  const ny = makeEnvFace('#3b4048', '#2a2e35', '#15181d', null, null);
  const pz = makeEnvFace('#1e4ea8', '#a8d8fa', '#282d34', 24, 22);
  const nz = makeEnvFace('#1e4ea8', '#a8d8fa', '#282d34', null, null);
  const cube = new THREE.CubeTexture([px, nx, py, ny, pz, nz]);
  if ('colorSpace' in cube && THREE.SRGBColorSpace) cube.colorSpace = THREE.SRGBColorSpace;
  cube.needsUpdate = true;
  goldEnvMap = cube;
  return goldEnvMap;
}

function createFallbackFlameTexture(blue = false) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(64, 210, 8, 64, 150, 120);
  if (blue) {
    grad.addColorStop(0, 'rgba(210, 245, 255, 1)');
    grad.addColorStop(0.35, 'rgba(35, 175, 255, 0.9)');
    grad.addColorStop(0.75, 'rgba(15, 95, 245, 0.45)');
    grad.addColorStop(1, 'rgba(0, 30, 180, 0)');
  } else {
    grad.addColorStop(0, 'rgba(255, 252, 210, 1)');
    grad.addColorStop(0.35, 'rgba(255, 165, 35, 0.9)');
    grad.addColorStop(0.75, 'rgba(235, 65, 15, 0.45)');
    grad.addColorStop(1, 'rgba(180, 20, 0, 0)');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 256);
  const tex = new THREE.CanvasTexture(c);
  if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function hue2rgb(p, q, t) {
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function createBlueHueCanvas(img, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  try {
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max === min) continue;
      const l = (max + min) * 0.5;
      const d = max - min;
      const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      let hue;
      if (max === r) hue = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) hue = (b - r) / d + 2;
      else hue = (r - g) / d + 4;
      hue = (hue / 6 + 0.5) % 1;
      const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      const p = 2 * l - q;
      data[i] = Math.round(hue2rgb(p, q, hue + 1 / 3) * 255);
      data[i + 1] = Math.round(hue2rgb(p, q, hue) * 255);
      data[i + 2] = Math.round(hue2rgb(p, q, hue - 1 / 3) * 255);
    }
    ctx.putImageData(imgData, 0, 0);
  } catch (_) {
    ctx.clearRect(0, 0, w, h);
    ctx.filter = 'hue-rotate(180deg) saturate(1.2)';
    ctx.drawImage(img, 0, 0, w, h);
    ctx.filter = 'none';
  }
  return c;
}

function initFlameTextures() {
  if (flameTextures.length) return;
  flameTextures = [createFallbackFlameTexture(false)];
  flameTexturesBlue = [createFallbackFlameTexture(true)];

  const img = new Image();
  img.onload = () => {
    if (!initialized && !flameTextures.length) return;
    const w = img.naturalWidth || img.width || 256;
    const h = img.naturalHeight || img.height || 512;
    flameAspect = h / Math.max(1, w);

    const buildVariant = drawFn => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      drawFn(ctx, w, h);
      const tex = new THREE.CanvasTexture(c);
      if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      return tex;
    };

    const makeVariantDrawers = (src) => [
      (ctx, cw, ch) => { ctx.drawImage(src, 0, 0, cw, ch); },
      (ctx, cw, ch) => {
        ctx.save();
        ctx.translate(cw, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(src, 0, 0, cw, ch);
        ctx.restore();
      },
      (ctx, cw, ch) => {
        const slices = 32, sh = ch / slices;
        for (let i = 0; i < slices; i++) {
          const sy = i * sh, tipFactor = 1 - i / slices;
          const shift = Math.sin(tipFactor * Math.PI * 2.6) * cw * 0.065 * tipFactor;
          ctx.drawImage(src, 0, sy, cw, sh + 1, shift, sy, cw, sh + 1);
        }
      },
      (ctx, cw, ch) => {
        const slices = 32, sh = ch / slices;
        for (let i = 0; i < slices; i++) {
          const sy = i * sh, tipFactor = 1 - i / slices;
          const shift = Math.cos(tipFactor * Math.PI * 2.4) * cw * 0.07 * tipFactor;
          ctx.save();
          ctx.translate(cw + shift, sy);
          ctx.scale(-1, 1);
          ctx.drawImage(src, 0, sy, cw, sh + 1, 0, 0, cw, sh + 1);
          ctx.restore();
        }
      },
      (ctx, cw, ch) => {
        const inset = cw * 0.07;
        ctx.drawImage(src, inset, 0, cw - inset * 2, ch);
      }
    ];

    const oldTextures = flameTextures;
    const oldBlueTextures = flameTexturesBlue;
    const blueSrc = createBlueHueCanvas(img, w, h);
    flameTextures = makeVariantDrawers(img).map(buildVariant);
    flameTexturesBlue = makeVariantDrawers(blueSrc).map(buildVariant);
    for (const ac of aircraftFleet) {
      const useBlue = ac.id === 'jet' && goldJetActive;
      const texSet = useBlue ? flameTexturesBlue : flameTextures;
      const blades = ac.mesh?.userData?.flameBlades || [];
      for (let i = 0; i < blades.length; i++) {
        const blade = blades[i];
        blade.texIdx = i % texSet.length;
        blade.mat.map = texSet[blade.texIdx];
      }
    }
    oldTextures.forEach(t => t.dispose());
    oldBlueTextures.forEach(t => t.dispose());
  };
  img.src = 'assets/textures/flame.png';
}

function buildBunker() {
  bunker = new THREE.Group();
  scene.add(bunker);
  const fy = AIRFIELD.y, rz = AIRFIELD.rz;
  const concrete = makeMat(0x9a9da3, { texType: 'concrete', wallDetail: true, roughness: 0.96 });
  const concreteDark = makeMat(0x6a6d74, { texType: 'concrete', wallDetail: true, roughness: 0.96 });
  const asphalt = material(0x2a2d32, { roughness: 0.93 });
  const paint = material(0xf3f4f6), yellow = material(0xf5c518);
  const floor = material(0x70757c, { roughness: 0.75 });
  const lamp=basic(0xfff4c8), red=basic(0xff2a2a);
  const steel=material(0x46504b);
  const {rx0,rx1,rh,hangerX0:left,hangerX1:right}=AIRFIELD;
  const mid=(rx0+rx1)/2, len=rx1-rx0;
  const block=(mat,x,z,w,d,h,b=0)=>{
    box(bunker,mat,x,fy+b+h/2,z,w,h,d);
    addSiteSolid(x-w/2,x+w/2,fy+b,fy+b+h,z-d/2,z+d/2);
  };
  const lights=[], markings=[], panels=[];
  box(bunker,asphalt,mid,fy+.1,rz,len,.2,2*rh);
  box(bunker,floor,648,fy+.1,rz,53,.2,44);
  box(bunker,concreteDark,731,fy+.09,rz+43,163,.18,56);
  for(let x=rx0+9;x<rx1-9;x+=14) markings.push([x,fy+.214,rz,7,.025,.45]);
  for(const side of [-1,1]){
    markings.push([mid,fy+.214,rz+side*13,len,.025,.32]);
    for(let x=rx0;x<rx1;x+=14) lights.push([x,fy+.28,rz+side*14,.4,.22,.4]);
    for(let i=1;i<=5;i++) markings.push([rx1-8,fy+.215,rz+side*i*2.2,12,.03,1.1]);
  }
  // Open hangars with ribbed blast walls, roof lighting and clear taxi aprons.
  for(const [x,z,dir] of [[(left+right)/2,rz,1],[650,rz+57,1],[919,rz-57,-1]]){
    box(bunker,floor,x,fy+.1,z,50,.2,44);
    block(concreteDark,x-dir*24,z,2,46,12);
    for(const side of [-1,1]){
      block(concrete,x,z+side*22,50,2,12);
      block(steel,x+dir*24,z+side*18,2,8,12);
      for(let k=-22;k<24;k+=5) panels.push([x+k,fy+6,z+side*23,.38,12,.35]);
      const beacon=new THREE.Mesh(new THREE.BoxGeometry(.5,.5,.5),red);
      beacon.position.set(x+dir*25,fy+10.5,z+side*14);
      bunker.add(beacon); beaconMeshes.push(beacon);
    }
    block(steel,x,z,51,47,1.2,11.7);
    for(const offset of [-10,0,10])lights.push([x,fy+11.5,z+offset,43,.15,.7]);
  }
  updateSites=buildSites(bunker);
  for(const side of [-1,1]){
    const a=side<0?605:812,b=side<0?790:978;
    block(concreteDark,(a+b)/2,rz+95,b-a,.55,2.5);
    block(concreteDark,978,rz+side*57,.55,76,2.5);
  }
  block(concreteDark,791.5,rz-95,373,.55,2.5);
  block(concreteDark,605,rz,.55,190,2.5);
  const sign=new THREE.Group();
  sign.position.set(801,fy+5.6,rz+87);
  createNeonSign(sign,'REDROCK AIR BASE   /   07',0,0,0,'#192320','#efdb9e',32,2.6);
  bunker.add(sign);
  addInstancedBoxes(bunker,paint,markings);
  addInstancedBoxes(bunker,lamp,lights);
  addInstancedBoxes(bunker,steel,panels);
  addInstancedBoxes(bunker,yellow,[[648,fy+.22,rz,49,.03,.35],[741,fy+.2,rz+56,125,.03,.32]]);
  return bunker;
}

function planform(points, depth) {
  return (side) => {
    const shape = new THREE.Shape(); points.forEach((p, i) => i ? shape.lineTo(side * p[0], p[1]) : shape.moveTo(side * p[0], p[1])); shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }); geo.rotateX(Math.PI / 2); geo.translate(0, depth / 2, 0); return geo;
  };
}

function drawRoundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function makeCanvasTex(canvas, isColor = true) {
  const tex = new THREE.CanvasTexture(canvas);
  if (isColor && 'colorSpace' in tex && THREE.SRGBColorSpace) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = 4;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return trackProcTex(tex);
}

function createLoftedGeometry(stations, radialSegs = 28, opts = {}) {
  const closeStart = opts.closeStart !== false;
  const closeEnd = opts.closeEnd !== false;
  const nS = stations.length;
  const nR = radialSegs + 1;
  const zMin = stations[0].z;
  const zMax = stations[nS - 1].z;
  const zSpan = Math.max(0.001, zMax - zMin);

  const positions = [];
  const uvs = [];
  const indices = [];

  for (let s = 0; s < nS; s++) {
    const st = stations[s];
    const hw = Math.max(0.002, st.hw);
    const top = Math.max(0.002, st.top);
    const bot = Math.max(0.002, st.bot);
    const cy = st.cy || 0;
    const chine = st.chine || 0;
    const flatBot = st.flatBot || 0;
    const topFlat = st.topFlat || 0;
    const hump = st.hump || 0;
    const zNorm = (st.z - zMin) / zSpan;

    for (let a = 0; a <= radialSegs; a++) {
      const v = a / radialSegs;
      const theta = -Math.PI * 0.5 - v * Math.PI * 2;
      const ct = Math.cos(theta);
      const stSin = Math.sin(theta);
      const absS = Math.abs(stSin);
      const x = ct * hw * (1 - chine * absS * 0.52);
      let yLocal;
      if (stSin >= 0) {
        yLocal = top * Math.pow(stSin, 1 - topFlat * 0.42);
        if (hump !== 0) {
          yLocal += hump * Math.pow(Math.sin(Math.PI * Math.abs(ct)), 1.6) * stSin;
        }
      } else {
        yLocal = -bot * Math.pow(-stSin, 1 - flatBot * 0.44);
      }
      positions.push(x, cy + yLocal, st.z);
      uvs.push(zNorm, v);
    }
  }

  for (let s = 0; s < nS - 1; s++) {
    const row0 = s * nR;
    const row1 = (s + 1) * nR;
    for (let a = 0; a < radialSegs; a++) {
      const i00 = row0 + a;
      const i01 = row0 + a + 1;
      const i10 = row1 + a;
      const i11 = row1 + a + 1;
      indices.push(i00, i10, i01);
      indices.push(i01, i10, i11);
    }
  }

  if (closeStart) {
    const st = stations[0];
    const centerIdx = positions.length / 3;
    positions.push(0, st.cy || 0, st.z);
    uvs.push(0, 0.5);
    const ringStart = positions.length / 3;
    for (let a = 0; a <= radialSegs; a++) {
      const si = a * 3;
      positions.push(positions[si], positions[si + 1], positions[si + 2]);
      uvs.push(0, a / radialSegs);
    }
    for (let a = 0; a < radialSegs; a++) {
      indices.push(centerIdx, ringStart + a, ringStart + a + 1);
    }
  }

  if (closeEnd) {
    const st = stations[nS - 1];
    const baseRow = (nS - 1) * nR;
    const centerIdx = positions.length / 3;
    positions.push(0, st.cy || 0, st.z);
    uvs.push(1, 0.5);
    const ringStart = positions.length / 3;
    for (let a = 0; a <= radialSegs; a++) {
      const si = (baseRow + a) * 3;
      positions.push(positions[si], positions[si + 1], positions[si + 2]);
      uvs.push(1, a / radialSegs);
    }
    for (let a = 0; a < radialSegs; a++) {
      indices.push(centerIdx, ringStart + a + 1, ringStart + a);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const nArr = geo.attributes.normal.array;
  for (let s = 0; s < nS; s++) {
    const i0 = (s * nR) * 3;
    const i1 = (s * nR + radialSegs) * 3;
    const nx = nArr[i0] + nArr[i1];
    const ny = nArr[i0 + 1] + nArr[i1 + 1];
    const nz = nArr[i0 + 2] + nArr[i1 + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    nArr[i0] = nArr[i1] = nx / len;
    nArr[i0 + 1] = nArr[i1 + 1] = ny / len;
    nArr[i0 + 2] = nArr[i1 + 2] = nz / len;
  }
  geo.attributes.normal.needsUpdate = true;
  return geo;
}

function createAirfoilPanel(stations, chordSegs = 12) {
  const nS = stations.length;
  const ringCount = chordSegs * 2 + 1;
  const positions = [];
  const uvs = [];
  const indices = [];

  const cumSpan = [0];
  let totalSpan = 0;
  for (let s = 1; s < nS; s++) {
    const a = stations[s - 1].le;
    const b = stations[s].le;
    totalSpan += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    cumSpan.push(totalSpan);
  }
  if (totalSpan < 0.001) totalSpan = 1;

  for (let s = 0; s < nS; s++) {
    const st = stations[s];
    const le = st.le, te = st.te, up = st.up || [0, 1, 0];
    const chord = Math.max(0.01, Math.hypot(te[0] - le[0], te[1] - le[1], te[2] - le[2]));
    const thick = st.thick ?? 0.1;
    const camber = st.camber ?? 0;
    const upLen = Math.hypot(up[0], up[1], up[2]) || 1;
    const ux = up[0] / upLen, uy = up[1] / upLen, uz = up[2] / upLen;
    const vCoord = cumSpan[s] / totalSpan;

    for (let k = 0; k < ringCount; k++) {
      let uFrac, upper;
      if (k <= chordSegs) {
        uFrac = 1 - k / chordSegs;
        upper = true;
      } else {
        uFrac = (k - chordSegs) / chordSegs;
        upper = false;
      }
      const u = 0.5 * (1 - Math.cos(Math.PI * uFrac));
      const yt = 5 * thick * chord * (
        0.2969 * Math.sqrt(Math.max(0, u)) -
        0.1260 * u -
        0.3516 * u * u +
        0.2843 * u * u * u -
        0.1036 * u * u * u * u
      );
      const yc = camber * chord * Math.sin(Math.PI * u);
      const nOff = upper ? (yc + yt) : (yc - yt);

      const px = le[0] + (te[0] - le[0]) * u + ux * nOff;
      const py = le[1] + (te[1] - le[1]) * u + uy * nOff;
      const pz = le[2] + (te[2] - le[2]) * u + uz * nOff;
      positions.push(px, py, pz);
      uvs.push(u, vCoord);
    }
  }

  const testK = Math.max(1, Math.floor(chordSegs * 0.5));
  const iA = testK * 3;
  const iB = (testK + 1) * 3;
  const iC = ringCount * 3 + testK * 3;
  const ax = positions[iB] - positions[iA], ay = positions[iB + 1] - positions[iA + 1], az = positions[iB + 2] - positions[iA + 2];
  const bx = positions[iC] - positions[iA], by = positions[iC + 1] - positions[iA + 1], bz = positions[iC + 2] - positions[iA + 2];
  const nx = ay * bz - az * by;
  const ny = az * bx - ax * bz;
  const nz = ax * by - ay * bx;
  const tUp = stations[0].up || [0, 1, 0];
  const flipWinding = (nx * tUp[0] + ny * tUp[1] + nz * tUp[2]) < 0;

  for (let s = 0; s < nS - 1; s++) {
    const r0 = s * ringCount;
    const r1 = (s + 1) * ringCount;
    for (let k = 0; k < ringCount - 1; k++) {
      const i00 = r0 + k;
      const i01 = r0 + k + 1;
      const i10 = r1 + k;
      const i11 = r1 + k + 1;
      if (flipWinding) {
        indices.push(i00, i10, i01);
        indices.push(i01, i10, i11);
      } else {
        indices.push(i00, i01, i10);
        indices.push(i01, i11, i10);
      }
    }
  }

  const addCap = (stationIdx, invert) => {
    const st = stations[stationIdx];
    const cx = (st.le[0] + st.te[0]) * 0.5;
    const cy = (st.le[1] + st.te[1]) * 0.5;
    const cz = (st.le[2] + st.te[2]) * 0.5;
    const base = stationIdx * ringCount;
    const cIdx = positions.length / 3;
    positions.push(cx, cy, cz);
    uvs.push(0.5, stationIdx === 0 ? 0 : 1);
    const start = positions.length / 3;
    for (let k = 0; k < ringCount; k++) {
      const pi = (base + k) * 3;
      positions.push(positions[pi], positions[pi + 1], positions[pi + 2]);
      uvs.push(uvs[(base + k) * 2], uvs[(base + k) * 2 + 1]);
    }
    const doFlip = flipWinding ? !invert : invert;
    for (let k = 0; k < ringCount - 1; k++) {
      if (doFlip) indices.push(cIdx, start + k + 1, start + k);
      else indices.push(cIdx, start + k, start + k + 1);
    }
  };
  addCap(0, true);
  addCap(nS - 1, false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createWheelAssembly(radius, width, tireMat, hubMat, darkMat) {
  const grp = new THREE.Group();
  const hw = width * 0.5;
  const rRim = radius * 0.54;
  const rSh = radius * 0.90;
  const profile = [
    new THREE.Vector2(rRim, -hw * 0.80),
    new THREE.Vector2(rSh, -hw),
    new THREE.Vector2(radius, -hw * 0.68),
    new THREE.Vector2(radius, hw * 0.68),
    new THREE.Vector2(rSh, hw),
    new THREE.Vector2(rRim, hw * 0.80),
    new THREE.Vector2(rRim * 0.92, 0)
  ];
  const tireGeo = new THREE.LatheGeometry(profile, 22);
  tireGeo.rotateZ(Math.PI / 2);
  grp.add(new THREE.Mesh(tireGeo, tireMat));

  const rimGeo = new THREE.CylinderGeometry(rRim * 1.03, rRim * 1.03, width * 0.78, 16);
  rimGeo.rotateZ(Math.PI / 2);
  grp.add(new THREE.Mesh(rimGeo, hubMat));

  const capGeo = new THREE.CylinderGeometry(rRim * 0.36, rRim * 0.44, width * 0.92, 12);
  capGeo.rotateZ(Math.PI / 2);
  grp.add(new THREE.Mesh(capGeo, darkMat));

  const spokeGeo = new THREE.BoxGeometry(width * 0.82, rRim * 1.65, Math.max(0.03, width * 0.14));
  for (let i = 0; i < 3; i++) {
    const sp = new THREE.Mesh(spokeGeo, darkMat);
    sp.rotation.x = (i * Math.PI) / 3;
    grp.add(sp);
  }
  return grp;
}

function createJetLiveryTextures() {
  const W = 1024, H = 512;
  const cMap = document.createElement('canvas'); cMap.width = W; cMap.height = H;
  const m = cMap.getContext('2d');
  const cBump = document.createElement('canvas'); cBump.width = W; cBump.height = H;
  const b = cBump.getContext('2d');
  const cRough = document.createElement('canvas'); cRough.width = W; cRough.height = H;
  const r = cRough.getContext('2d');

  m.fillStyle = '#5c6672';
  m.fillRect(0, 0, W, H);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, W, H);
  r.fillStyle = '#525252';
  r.fillRect(0, 0, W, H);

  const shadeGrad = m.createLinearGradient(0, 0, 0, H);
  shadeGrad.addColorStop(0.0, '#727e8c');
  shadeGrad.addColorStop(0.24, '#56606d');
  shadeGrad.addColorStop(0.5, '#424a55');
  shadeGrad.addColorStop(0.76, '#56606d');
  shadeGrad.addColorStop(1.0, '#727e8c');
  m.fillStyle = shadeGrad;
  m.fillRect(0, 0, W, H);

  m.fillStyle = '#47505c';
  const polys = [
    [[80, 120], [260, 80], [340, 210], [180, 290]],
    [[420, 60], [640, 110], [580, 260], [390, 220]],
    [[660, 240], [880, 190], [840, 380], [620, 350]],
    [[160, 320], [420, 290], [480, 440], [210, 460]]
  ];
  for (const pts of polys) {
    m.beginPath();
    pts.forEach((p, idx) => idx ? m.lineTo(p[0], p[1]) : m.moveTo(p[0], p[1]));
    m.closePath();
    m.fill();
  }

  const drawPanel = (x, y, w, h, fill) => {
    m.fillStyle = fill;
    m.fillRect(x, y, w, h);
    m.strokeStyle = '#7c8794';
    m.lineWidth = 4;
    m.strokeRect(x, y, w, h);
    m.strokeStyle = 'rgba(20,24,30,0.65)';
    m.lineWidth = 1.4;
    m.strokeRect(x, y, w, h);

    b.strokeStyle = '#3a3a3a';
    b.lineWidth = 2.5;
    b.strokeRect(x, y, w, h);
    r.fillStyle = '#6c6c6c';
    r.fillRect(x, y, w, h);
    r.strokeStyle = '#8d8d8d';
    r.lineWidth = 4;
    r.strokeRect(x, y, w, h);
  };

  for (let gx = 40; gx < W - 40; gx += 116) {
    for (let gy = 24; gy < H - 24; gy += 92) {
      const tint = ((gx + gy) % 232 === 0) ? 'rgba(98,108,120,0.34)' : 'rgba(62,70,80,0.22)';
      drawPanel(gx, gy, 108, 84, tint);
      b.fillStyle = '#505050';
      m.fillStyle = 'rgba(24,28,34,0.45)';
      for (let rx = gx + 10; rx < gx + 104; rx += 16) {
        b.fillRect(rx, gy + 6, 2, 2);
        b.fillRect(rx, gy + 76, 2, 2);
        m.fillRect(rx, gy + 6, 1.5, 1.5);
        m.fillRect(rx, gy + 76, 1.5, 1.5);
      }
    }
  }

  m.fillStyle = '#2d333b';
  m.fillRect(W - 110, 0, 110, H);
  b.strokeStyle = '#222';
  b.lineWidth = 4;
  b.beginPath(); b.moveTo(W - 110, 0); b.lineTo(W - 110, H); b.stroke();

  for (let i = 0; i < 42; i++) {
    const sy = Math.random() * H;
    const sx = Math.random() * (W * 0.72);
    const len = 60 + Math.random() * 140;
    const sg = m.createLinearGradient(sx, sy, sx + len, sy);
    sg.addColorStop(0, 'rgba(18,20,24,0.24)');
    sg.addColorStop(1, 'rgba(18,20,24,0)');
    m.fillStyle = sg;
    m.fillRect(sx, sy, len, 2 + Math.random() * 4);
  }

  for (const sy of [H * 0.25, H * 0.75]) {
    m.fillStyle = 'rgba(204,52,52,0.72)';
    m.beginPath();
    m.moveTo(640, sy - 8); m.lineTo(662, sy); m.lineTo(640, sy + 8);
    m.closePath(); m.fill();
    m.fillStyle = 'rgba(215,222,230,0.45)';
    m.fillRect(510, sy - 2, 34, 4);
    m.fillRect(360, sy - 2, 28, 3);
  }

  for (const sy of [H * 0.25, H * 0.75]) {
    m.fillStyle = 'rgba(30,36,44,0.58)';
    m.fillRect(280, sy - 6, 48, 12);
    m.beginPath(); m.arc(304, sy, 10, 0, Math.PI * 2); m.fill();
    m.strokeStyle = 'rgba(180,190,202,0.55)';
    m.lineWidth = 1.6;
    m.strokeRect(280, sy - 6, 48, 12);
  }

  return {
    map: makeCanvasTex(cMap, true),
    bumpMap: makeCanvasTex(cBump, false),
    roughnessMap: makeCanvasTex(cRough, false)
  };
}

function createJetNozzleTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0.0, '#1e2024');
  g.addColorStop(0.35, '#3b3532');
  g.addColorStop(0.65, '#464d5e');
  g.addColorStop(0.88, '#282c36');
  g.addColorStop(1.0, '#16171a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 128);
  for (let x = 0; x < 512; x += 32) {
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(x, 0, 3, 128);
    ctx.fillStyle = 'rgba(155,140,120,0.22)';
    ctx.fillRect(x + 4, 0, 4, 128);
  }
  return makeCanvasTex(c, true);
}

function createJetMFDTexture() {
  const W = 512, H = 192;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#050b0e';
  ctx.fillRect(0, 0, W, H);

  // Left MFD: tactical radar scope
  ctx.fillStyle = '#03120c';
  drawRoundRect(ctx, 10, 10, 154, 172, 6); ctx.fill();
  ctx.strokeStyle = '#10b981'; ctx.lineWidth = 2.5;
  drawRoundRect(ctx, 10, 10, 154, 172, 6); ctx.stroke();
  const rcx = 87, rcy = 148;
  ctx.strokeStyle = 'rgba(16,185,129,0.45)'; ctx.lineWidth = 1.4;
  for (const rad of [34, 68, 102]) {
    ctx.beginPath(); ctx.arc(rcx, rcy, rad, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
  }
  for (const ang of [-0.62, -0.31, 0, 0.31, 0.62]) {
    ctx.beginPath();
    ctx.moveTo(rcx, rcy);
    ctx.lineTo(rcx + Math.sin(ang) * 106, rcy - Math.cos(ang) * 106);
    ctx.stroke();
  }
  const sweep = ctx.createLinearGradient(rcx, rcy, rcx + 52, rcy - 88);
  sweep.addColorStop(0, 'rgba(52,211,153,0.42)');
  sweep.addColorStop(1, 'rgba(52,211,153,0)');
  ctx.fillStyle = sweep;
  ctx.beginPath(); ctx.moveTo(rcx, rcy); ctx.arc(rcx, rcy, 104, -1.25, -0.92); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = '#6ee7b7'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(rcx, rcy); ctx.lineTo(rcx + 56, rcy - 88); ctx.stroke();
  ctx.fillStyle = '#34d399';
  ctx.fillRect(62, 74, 7, 7); ctx.fillRect(114, 92, 6, 6);
  ctx.fillStyle = '#facc15';
  ctx.beginPath(); ctx.moveTo(96, 62); ctx.lineTo(101, 70); ctx.lineTo(91, 70); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#34d399'; ctx.font = 'bold 12px monospace';
  ctx.fillText('RDR', 20, 28); ctx.fillText('TWS', 130, 28);
  // Center MFD: attitude indicator & heading arc (no speed/altitude scales)
  ctx.save();
  drawRoundRect(ctx, 179, 10, 154, 172, 6); ctx.clip();
  const skyG = ctx.createLinearGradient(0, 10, 0, 96);
  skyG.addColorStop(0, '#0c4a6e'); skyG.addColorStop(1, '#0284c7');
  ctx.fillStyle = skyG; ctx.fillRect(179, 10, 154, 86);
  const gndG = ctx.createLinearGradient(0, 96, 0, 182);
  gndG.addColorStop(0, '#92400e'); gndG.addColorStop(1, '#451a03');
  ctx.fillStyle = gndG; ctx.fillRect(179, 96, 154, 86);
  ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(179, 96); ctx.lineTo(333, 96); ctx.stroke();
  ctx.lineWidth = 1.6;
  for (const dy of [-40, -20, 20, 40]) {
    ctx.beginPath();
    ctx.moveTo(234, 96 + dy); ctx.lineTo(278, 96 + dy);
    ctx.stroke();
  }
  ctx.strokeStyle = '#facc15'; ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(222, 96); ctx.lineTo(244, 96); ctx.lineTo(244, 104);
  ctx.moveTo(290, 96); ctx.lineTo(268, 96); ctx.lineTo(268, 104);
  ctx.stroke();
  ctx.fillStyle = '#facc15'; ctx.fillRect(253, 93, 6, 6);
  ctx.strokeStyle = '#e2e8f0'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(256, 96, 58, Math.PI * 1.25, Math.PI * 1.75); ctx.stroke();
  ctx.fillStyle = 'rgba(2,6,23,0.72)'; ctx.fillRect(179, 152, 154, 30);
  ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(192, 166); ctx.lineTo(320, 166); ctx.stroke();
  ctx.fillStyle = '#e0f2fe'; ctx.font = 'bold 11px monospace';
  ctx.textAlign = 'center'; ctx.fillText('HDG', 256, 177);
  ctx.textAlign = 'left';
  ctx.restore();
  ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2.5;
  drawRoundRect(ctx, 179, 10, 154, 172, 6); ctx.stroke();

  // Right MFD: engines, hydraulics & weapons stores
  ctx.fillStyle = '#090e12';
  drawRoundRect(ctx, 348, 10, 154, 172, 6); ctx.fill();
  ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 2.5;
  drawRoundRect(ctx, 348, 10, 154, 172, 6); ctx.stroke();
  ctx.fillStyle = '#fbbf24'; ctx.font = 'bold 12px monospace';
  ctx.fillText('ENG / STORES', 360, 28);
  const drawBar = (x, hPct, col, label) => {
    ctx.strokeStyle = 'rgba(148,163,184,0.5)'; ctx.lineWidth = 1.4;
    ctx.strokeRect(x, 38, 22, 66);
    const bh = Math.round(62 * hPct);
    ctx.fillStyle = col;
    ctx.fillRect(x + 2, 102 - bh, 18, bh);
    ctx.fillStyle = '#cbd5e1'; ctx.font = '10px monospace';
    ctx.fillText(label, x + 2, 116);
  };
  drawBar(362, 0.86, '#22c55e', 'L1');
  drawBar(392, 0.88, '#22c55e', 'R2');
  drawBar(428, 0.72, '#38bdf8', 'HYD');
  drawBar(458, 0.64, '#f59e0b', 'TMP');
  ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(425, 130); ctx.lineTo(372, 156); ctx.lineTo(478, 156); ctx.closePath();
  ctx.stroke();
  ctx.fillStyle = '#4ade80';
  for (const sx of [376, 396, 448, 468]) ctx.fillRect(sx, 158, 6, 12);
  ctx.fillStyle = '#facc15';
  ctx.fillRect(421, 158, 8, 16);

  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1);

  return makeCanvasTex(c, true);
}

function createJetHudTexture() {
  const S = 512;
  const c = document.createElement('canvas'); c.width = S; c.height = S;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, S, S);
  ctx.fillStyle = 'rgba(52,255,138,0.045)';
  ctx.fillRect(0, 0, S, S);

  ctx.strokeStyle = '#4cff9a';
  ctx.shadowColor = 'rgba(52,255,138,0.65)';
  ctx.shadowBlur = 6;
  ctx.lineCap = 'round';

  // Heading compass scale across top
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(116, 62); ctx.lineTo(396, 62); ctx.stroke();
  for (let x = 128; x <= 384; x += 32) {
    const major = ((x - 256) % 64 === 0);
    ctx.beginPath(); ctx.moveTo(x, 62); ctx.lineTo(x, major ? 44 : 52); ctx.stroke();
  }
  ctx.beginPath(); ctx.moveTo(256, 66); ctx.lineTo(246, 82); ctx.lineTo(266, 82); ctx.closePath(); ctx.stroke();

  // Center velocity vector / gun reticle
  ctx.lineWidth = 4.5;
  ctx.beginPath(); ctx.arc(256, 256, 24, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = '#4cff9a';
  ctx.beginPath(); ctx.arc(256, 256, 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath();
  ctx.moveTo(202, 256); ctx.lineTo(232, 256);
  ctx.moveTo(280, 256); ctx.lineTo(310, 256);
  ctx.moveTo(256, 232); ctx.lineTo(256, 208);
  ctx.stroke();
  // Horizon line & pitch ladder ticks (no speed/alt tapes)
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(74, 256); ctx.lineTo(174, 256);
  ctx.moveTo(338, 256); ctx.lineTo(438, 256);
  ctx.stroke();
  for (const dy of [-108, -56, 56, 108]) {
    ctx.setLineDash(dy > 0 ? [12, 9] : []);
    ctx.beginPath();
    ctx.moveTo(116, 256 + dy); ctx.lineTo(188, 256 + dy);
    ctx.moveTo(188, 256 + dy); ctx.lineTo(188, 256 + dy + (dy > 0 ? -12 : 12));
    ctx.moveTo(324, 256 + dy); ctx.lineTo(396, 256 + dy);
    ctx.moveTo(324, 256 + dy); ctx.lineTo(324, 256 + dy + (dy > 0 ? -12 : 12));
    ctx.stroke();
  }
  ctx.setLineDash([]);

  ctx.lineWidth = 3;
  const B = 28, M = 22;
  ctx.beginPath();
  ctx.moveTo(M, M + B); ctx.lineTo(M, M); ctx.lineTo(M + B, M);
  ctx.moveTo(S - M - B, M); ctx.lineTo(S - M, M); ctx.lineTo(S - M, M + B);
  ctx.moveTo(M, S - M - B); ctx.lineTo(M, S - M); ctx.lineTo(M + B, S - M);
  ctx.moveTo(S - M - B, S - M); ctx.lineTo(S - M, S - M); ctx.lineTo(S - M, S - M - B);
  ctx.stroke();

  return makeCanvasTex(c, true);
}

function createJetConsoleTexture() {
  const W = 256, H = 512;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#181c22';
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#eab308';
  ctx.fillRect(0, 0, 14, H);
  ctx.fillStyle = '#111827';
  for (let y = -16; y < H + 16; y += 28) {
    ctx.beginPath();
    ctx.moveTo(0, y); ctx.lineTo(14, y + 12); ctx.lineTo(14, y + 24); ctx.lineTo(0, y + 12);
    ctx.closePath(); ctx.fill();
  }

  for (const py of [16, 138, 260, 382]) {
    ctx.fillStyle = '#20262e';
    drawRoundRect(ctx, 26, py, 212, 108, 6); ctx.fill();
    ctx.strokeStyle = '#39414c'; ctx.lineWidth = 2;
    drawRoundRect(ctx, 26, py, 212, 108, 6); ctx.stroke();

    for (let k = 0; k < 3; k++) {
      const kx = 60 + k * 68, ky = py + 32;
      ctx.fillStyle = '#0f1318';
      ctx.beginPath(); ctx.arc(kx, ky, 14, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#64748b'; ctx.lineWidth = 2; ctx.stroke();
      ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(kx + (k - 1) * 7, ky - 10); ctx.stroke();
    }

    for (let b = 0; b < 5; b++) {
      const bx = 42 + b * 38, by = py + 68;
      ctx.fillStyle = (b === 0 && py === 16) ? '#dc2626' : (b % 3 === 0 ? '#10b981' : (b % 2 === 0 ? '#f59e0b' : '#38bdf8'));
      ctx.globalAlpha = 0.85;
      ctx.fillRect(bx, by, 24, 14);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 2;
      ctx.strokeRect(bx, by, 24, 14);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(bx + 8, by + 22, 8, 12);
    }
  }
  return makeCanvasTex(c, true);
}

function createBoeingCockpitTexture() {
  const W = 512, H = 192;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#060a0f';
  ctx.fillRect(0, 0, W, H);

  // Left: PFD attitude + heading rose (no speed/alt tapes)
  ctx.save();
  drawRoundRect(ctx, 12, 12, 152, 168, 8); ctx.clip();
  ctx.fillStyle = '#0369a1'; ctx.fillRect(12, 12, 152, 76);
  ctx.fillStyle = '#78350f'; ctx.fillRect(12, 88, 152, 54);
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.moveTo(12, 88); ctx.lineTo(164, 88); ctx.stroke();
  ctx.strokeStyle = '#e879f9'; ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(64, 88); ctx.lineTo(112, 88);
  ctx.moveTo(88, 66); ctx.lineTo(88, 110);
  ctx.stroke();
  ctx.fillStyle = '#0b1120'; ctx.fillRect(12, 142, 152, 38);
  ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(88, 198, 44, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = '#475569'; ctx.lineWidth = 3;
  drawRoundRect(ctx, 12, 12, 152, 168, 8); ctx.stroke();

  // Center: Navigation / weather radar map
  ctx.fillStyle = '#020617';
  drawRoundRect(ctx, 180, 12, 152, 168, 8); ctx.fill();
  ctx.strokeStyle = 'rgba(56,189,248,0.45)'; ctx.lineWidth = 1.4;
  for (const r of [38, 76, 114]) {
    ctx.beginPath(); ctx.arc(256, 162, r, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
  }
  ctx.fillStyle = 'rgba(34,197,94,0.35)';
  ctx.beginPath(); ctx.ellipse(226, 86, 22, 12, 0.3, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(250,204,21,0.32)';
  ctx.beginPath(); ctx.ellipse(228, 86, 9, 5, 0.3, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#e879f9'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(256, 162); ctx.lineTo(256, 94); ctx.lineTo(286, 48); ctx.stroke();
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(252, 90, 8, 8);
  ctx.strokeStyle = '#475569'; ctx.lineWidth = 3;
  drawRoundRect(ctx, 180, 12, 152, 168, 8); ctx.stroke();

  // Right: EICAS twin turbine circular gauges
  ctx.fillStyle = '#090d14';
  drawRoundRect(ctx, 348, 12, 152, 168, 8); ctx.fill();
  for (const gx of [394, 456]) {
    for (const gy of [62, 120]) {
      ctx.strokeStyle = '#475569'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(gx, gy, 21, Math.PI * 0.75, Math.PI * 2.15); ctx.stroke();
      ctx.strokeStyle = '#22c55e'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(gx, gy, 21, Math.PI * 0.75, Math.PI * 1.68); ctx.stroke();
      ctx.strokeStyle = '#f8fafc'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + 11, gy - 12); ctx.stroke();
    }
  }
  ctx.fillStyle = '#22c55e';
  ctx.fillRect(366, 156, 36, 12);
  ctx.fillRect(412, 156, 36, 12);
  ctx.fillRect(458, 156, 26, 12);
  ctx.strokeStyle = '#475569'; ctx.lineWidth = 3;
  drawRoundRect(ctx, 348, 12, 152, 168, 8); ctx.stroke();

  return makeCanvasTex(c, true);
}

function createBoeingFuselageTextures() {
  const W = 1024, H = 512;
  const cMap = document.createElement('canvas'); cMap.width = W; cMap.height = H;
  const m = cMap.getContext('2d');
  const cBump = document.createElement('canvas'); cBump.width = W; cBump.height = H;
  const b = cBump.getContext('2d');

  m.fillStyle = '#f5f7fa';
  m.fillRect(0, 0, W, H);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, W, H);

  m.fillStyle = '#c8d2de';
  m.fillRect(0, 0, W, H * 0.14);
  m.fillRect(0, H * 0.86, W, H * 0.14);

  const drawSideStripe = (centerY, flipUp) => {
    const dir = flipUp ? -1 : 1;
    m.fillStyle = '#0e3c8c';
    m.beginPath();
    m.moveTo(0, centerY + dir * 24);
    m.bezierCurveTo(W * 0.25, centerY + dir * 20, W * 0.55, centerY + dir * 10, W * 0.90, centerY + dir * 14);
    m.lineTo(W * 0.90, centerY + dir * 32);
    m.bezierCurveTo(W * 0.55, centerY + dir * 28, W * 0.25, centerY + dir * 48, 0, centerY + dir * 64);
    m.closePath();
    m.fill();

    m.fillStyle = '#0ea5e9';
    m.beginPath();
    m.moveTo(0, centerY + dir * 16);
    m.bezierCurveTo(W * 0.30, centerY + dir * 12, W * 0.65, centerY + dir * 4, W * 0.90, centerY + dir * 9);
    m.lineTo(W * 0.90, centerY + dir * 15);
    m.bezierCurveTo(W * 0.65, centerY + dir * 11, W * 0.30, centerY + dir * 21, 0, centerY + dir * 26);
    m.closePath();
    m.fill();

    m.fillStyle = '#94a3b8';
    m.fillRect(0, centerY + dir * 33, W * 0.90, dir * 3);
  };
  drawSideStripe(H * 0.75, false);   
  drawSideStripe(H * 0.25, true);    

  b.strokeStyle = '#585858';
  b.lineWidth = 1.6;
  m.strokeStyle = 'rgba(100,116,139,0.22)';
  m.lineWidth = 1;
  for (let x = 64; x < W; x += 64) {
    m.beginPath(); m.moveTo(x, 0); m.lineTo(x, H); m.stroke();
    b.beginPath(); b.moveTo(x, 0); b.lineTo(x, H); b.stroke();
  }
  for (let y = 32; y < H; y += 32) {
    m.beginPath(); m.moveTo(0, y); m.lineTo(W, y); m.stroke();
    b.beginPath(); b.moveTo(0, y); b.lineTo(W, y); b.stroke();
  }

  m.strokeStyle = 'rgba(51,65,85,0.45)';
  m.lineWidth = 2.5;
  m.beginPath(); m.moveTo(W * 0.905, 0); m.lineTo(W * 0.905, H); m.stroke();
  m.fillStyle = '#e2e8f0';
  m.fillRect(W * 0.905, 0, W * 0.095, H);

  const drawDoor = (x, cy, w, h, isExit) => {
    m.strokeStyle = '#475569';
    m.lineWidth = 2.2;
    drawRoundRect(m, x, cy - h * 0.5, w, h, 4);
    m.stroke();
    if (!isExit) {
      m.fillStyle = '#0f172a';
      drawRoundRect(m, x + w * 0.3, cy - h * 0.34, w * 0.4, h * 0.24, 3);
      m.fill();
      m.fillStyle = '#94a3b8';
      m.fillRect(x + w * 0.65, cy + h * 0.05, 4, 8);
    }
    b.strokeStyle = '#303030';
    b.lineWidth = 2.4;
    drawRoundRect(b, x, cy - h * 0.5, w, h, 4);
    b.stroke();
  };
  for (const cy of [H * 0.74, H * 0.26]) {
    drawDoor(W * 0.75, cy, 20, 48, false);
    drawDoor(W * 0.24, cy, 20, 48, false);
    drawDoor(W * 0.50, cy, 13, 30, true);
    drawDoor(W * 0.46, cy, 13, 30, true);
  }

  m.save();
  m.translate(W * 0.62, H * 0.685);
  m.font = '900 32px Inter, Arial, sans-serif';
  m.fillStyle = '#0e3c8c';
  m.textAlign = 'center';
  m.textBaseline = 'middle';
  m.fillText('AURA AIR', 0, 0);
  m.font = '700 11px Inter, Arial, sans-serif';
  m.fillStyle = '#0284c7';
  m.fillText('N787AR', -138, 12);
  m.restore();

  m.save();
  m.translate(W * 0.62, H * 0.315);
  m.rotate(Math.PI);
  m.font = '900 32px Inter, Arial, sans-serif';
  m.fillStyle = '#0e3c8c';
  m.textAlign = 'center';
  m.textBaseline = 'middle';
  m.fillText('AURA AIR', 0, 0);
  m.font = '700 11px Inter, Arial, sans-serif';
  m.fillStyle = '#0284c7';
  m.fillText('N787AR', -138, 12);
  m.restore();

  const grime = m.createLinearGradient(W * 0.30, 0, W * 0.56, 0);
  grime.addColorStop(0, 'rgba(30,36,44,0)');
  grime.addColorStop(0.7, 'rgba(30,36,44,0.16)');
  grime.addColorStop(1, 'rgba(30,36,44,0)');
  m.fillStyle = grime;
  m.fillRect(W * 0.30, 0, W * 0.26, H * 0.08);
  m.fillRect(W * 0.30, H * 0.92, W * 0.26, H * 0.08);

  return {
    map: makeCanvasTex(cMap, true),
    bumpMap: makeCanvasTex(cBump, false)
  };
}

function createBoeingTailTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0.0, '#1e40af');
  g.addColorStop(0.55, '#0e3c8c');
  g.addColorStop(1.0, '#092458');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);

  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.moveTo(0, 420);
  ctx.bezierCurveTo(180, 350, 260, 170, 512, 100);
  ctx.lineTo(512, 180);
  ctx.bezierCurveTo(280, 240, 210, 410, 0, 500);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#e0f2fe';
  ctx.beginPath();
  ctx.moveTo(60, 465);
  ctx.bezierCurveTo(230, 385, 310, 220, 512, 175);
  ctx.lineTo(512, 212);
  ctx.bezierCurveTo(320, 260, 250, 415, 60, 502);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(0, 0, 30, 512);
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(370, 0); ctx.lineTo(370, 512); ctx.stroke();

  return makeCanvasTex(c, true);
}

function createBoeingWingTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#dce2ea';
  ctx.fillRect(0, 0, 512, 512);
  ctx.fillStyle = '#c9d1dc';
  ctx.fillRect(96, 0, 232, 512);
  const slatGrad = ctx.createLinearGradient(0, 0, 56, 0);
  slatGrad.addColorStop(0, '#f1f5f9');
  slatGrad.addColorStop(0.55, '#94a3b8');
  slatGrad.addColorStop(1, '#e2e8f0');
  ctx.fillStyle = slatGrad;
  ctx.fillRect(0, 0, 56, 512);

  ctx.strokeStyle = 'rgba(51,65,85,0.42)';
  ctx.lineWidth = 2;
  for (let y = 32; y < 512; y += 48) {
    ctx.beginPath(); ctx.moveTo(56, y); ctx.lineTo(512, y); ctx.stroke();
  }
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(56, 0); ctx.lineTo(56, 512); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(328, 0); ctx.lineTo(328, 512); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(382, 0); ctx.lineTo(382, 512); ctx.stroke();

  ctx.strokeStyle = 'rgba(71,85,105,0.55)';
  ctx.lineWidth = 3;
  ctx.strokeRect(108, 412, 200, 92);

  const fg = ctx.createLinearGradient(328, 0, 512, 0);
  fg.addColorStop(0, 'rgba(30,41,59,0.22)');
  fg.addColorStop(1, 'rgba(30,41,59,0.04)');
  ctx.fillStyle = fg;
  ctx.fillRect(328, 0, 184, 512);

  return makeCanvasTex(c, true);
}

function getFlameGeo() {
  if (!sharedFlameGeo) {
    sharedFlameGeo = new THREE.PlaneGeometry(1, 1);
    sharedFlameGeo.translate(0, 0.5, 0);
  }
  return sharedFlameGeo;
}

function attachFlameBlades(parent, x, y, z, scale = 1, sideOffset = 0, bladesList) {
  const flameGeo = getFlameGeo();

  const starConfig = [
    { angle: 0, width: 1.18 * scale, lengthMult: 1.0 * scale, minOp: 0.42, maxOp: 0.78, tint: 0xffffff },
    { angle: Math.PI / 4, width: 1.18 * scale, lengthMult: 0.98 * scale, minOp: 0.42, maxOp: 0.78, tint: 0xffe6cc },
    { angle: Math.PI / 2, width: 1.18 * scale, lengthMult: 1.0 * scale, minOp: 0.42, maxOp: 0.78, tint: 0xffffff },
    { angle: (3 * Math.PI) / 4, width: 1.18 * scale, lengthMult: 0.98 * scale, minOp: 0.42, maxOp: 0.78, tint: 0xffe6cc },
    { angle: Math.PI / 8, width: 0.78 * scale, lengthMult: 0.78 * scale, minOp: 0.62, maxOp: 0.96, tint: 0xfff6d6 },
    { angle: (5 * Math.PI) / 8, width: 0.78 * scale, lengthMult: 0.78 * scale, minOp: 0.62, maxOp: 0.96, tint: 0xfff6d6 }
  ];

  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);
  pivot.rotation.x = -Math.PI / 2;
  parent.add(pivot);

  for (let k = 0; k < starConfig.length; k++) {
    const cfg = starConfig[k];
    const texIdx = (k + sideOffset) % flameTextures.length;
    const mat = new THREE.MeshBasicMaterial({
      map: flameTextures[texIdx],
      color: cfg.tint,
      transparent: true,
      opacity: cfg.maxOp,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const mesh = new THREE.Mesh(flameGeo, mat);
    mesh.rotation.y = cfg.angle;
    mesh.renderOrder = 2;
    pivot.add(mesh);
    bladesList.push({
      mesh,
      mat,
      origTint: cfg.tint,
      baseWidth: cfg.width,
      lengthMult: cfg.lengthMult,
      minOp: cfg.minOp,
      maxOp: cfg.maxOp,
      baseOpacity: (cfg.minOp + cfg.maxOp) * 0.5,
      flip: k % 2 ? -1 : 1,
      texIdx
    });
  }
}

function buildJet() {
  initFlameTextures();
  jet = new THREE.Group();
  const bladesList = [];
  const scratch = getMetalScratchTex();
  const livery = createJetLiveryTextures();
  const nozzleTex = createJetNozzleTexture();
  const localEnv = scene.environment ? null : getGoldEnvMap();

  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, clearcoat: 0.92, clearcoatRoughness: 0.13,
    map: livery.map,
    bumpMap: livery.bumpMap,
    bumpScale: 0.045,
    roughnessMap: livery.roughnessMap,
    metalness: 0.58,
    roughness: 0.34,
    envMap: localEnv,
    envMapIntensity: 0.95
  });
  const wingMat = material(0x5a6470, {
    bumpMap: livery.bumpMap,
    bumpScale: 0.025,
    metalness: 0.66,
    roughness: 0.33,
    roughnessMap: scratch,
    metalnessMap: scratch,
    envMap: localEnv,
    envMapIntensity: 0.95
  });
  const tailMat = material(0x4b5563, {
    metalness: 0.65,
    roughness: 0.32,
    roughnessMap: scratch,
    metalnessMap: scratch,
    envMap: localEnv,
    envMapIntensity: 0.95
  });
  const accentRed = material(0x9f2326, {
    metalness: 0.48,
    roughness: 0.34,
    envMap: localEnv,
    envMapIntensity: 0.72
  });
  const darkMetal = material(0x1b2028, {
    metalness: 0.88,
    roughness: 0.24,
    roughnessMap: scratch,
    metalnessMap: scratch,
    envMap: localEnv,
    envMapIntensity: 1.05
  });
  const radomeMat = material(0x2c333c, {
    metalness: 0.24,
    roughness: 0.46,
    envMap: localEnv,
    envMapIntensity: 0.65
  });
  const chromeMat = material(0xdbe2ea, {
    metalness: 0.96,
    roughness: 0.14,
    envMap: localEnv,
    envMapIntensity: 1.35
  });
  const nozzleMat = material(0xffffff, {
    map: nozzleTex,
    metalness: 0.90,
    roughness: 0.28,
    envMap: localEnv,
    envMapIntensity: 1.25
  });
  const ductDarkMat = material(0x0b0e12, { metalness: 0.2, roughness: 0.92 });
  const tireMat = material(0x16181c, { metalness: 0.08, roughness: 0.9 });
  const hubMat = material(0x9aa4b2, { metalness: 0.82, roughness: 0.3, envMap: localEnv, envMapIntensity: 1.0 });
  const missileBodyMat = material(0xdce2ea, { metalness: 0.35, roughness: 0.36, envMap: localEnv, envMapIntensity: 0.85 });
  const seekerMat = material(0x111827, { metalness: 0.85, roughness: 0.08, envMap: localEnv, envMapIntensity: 1.6 });
  const oliveMat = material(0x3a4434, { metalness: 0.35, roughness: 0.56 });
  const bandYellow = material(0xeab308, { roughness: 0.42 });
  const abGlowMat = basic(0xff7a18, { transparent: true, opacity: 0.72, side: THREE.DoubleSide });
  const slimeLightMat = basic(0xb4f056, { transparent: true, opacity: 0.75 });
  const taxiLightMat = basic(0xfffbe0);
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xc89b42,
    metalness: 0.42,
    roughness: 0.05,
    transparent: true,
    opacity: 0.56,
    ior: 1.52,
    reflectivity: 1.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    side: THREE.DoubleSide,
    depthWrite: false,
    envMap: localEnv,
    envMapIntensity: 1.85
  });

  const fuseStations = [
    { z: -6.25, hw: 1.48, top: 0.62, bot: 0.54, cy: -0.05, chine: 0.62, flatBot: 0.55, hump: 0.16 },
    { z: -4.40, hw: 1.72, top: 0.76, bot: 0.62, cy: -0.04, chine: 0.72, flatBot: 0.60, hump: 0.22 },
    { z: -1.80, hw: 1.82, top: 0.86, bot: 0.68, cy: -0.02, chine: 0.78, flatBot: 0.68, hump: 0.18 },
    { z:  0.80, hw: 1.74, top: 0.90, bot: 0.66, cy:  0.00, chine: 0.82, flatBot: 0.66, hump: 0.06 },
    { z:  2.75, hw: 1.38, top: 0.74, bot: 0.58, cy:  0.02, chine: 0.80, flatBot: 0.54 },
    { z:  4.65, hw: 1.05, top: 0.64, bot: 0.50, cy:  0.00, chine: 0.76, flatBot: 0.42 },
    { z:  6.45, hw: 0.78, top: 0.54, bot: 0.40, cy: -0.04, chine: 0.68, flatBot: 0.30 },
    { z:  8.05, hw: 0.52, top: 0.38, bot: 0.29, cy: -0.06, chine: 0.48, flatBot: 0.18 }
  ];
  jet.add(new THREE.Mesh(createLoftedGeometry(fuseStations, 32, { closeStart: true, closeEnd: true }), bodyMat));

  const radomeStations = [
    { z:  8.02, hw: 0.52, top: 0.38, bot: 0.29, cy: -0.06, chine: 0.44, flatBot: 0.16 },
    { z:  8.95, hw: 0.34, top: 0.25, bot: 0.20, cy: -0.06, chine: 0.22 },
    { z:  9.78, hw: 0.16, top: 0.13, bot: 0.12, cy: -0.06 },
    { z: 10.38, hw: 0.025, top: 0.025, bot: 0.025, cy: -0.06 }
  ];
  jet.add(new THREE.Mesh(createLoftedGeometry(radomeStations, 20, { closeStart: false, closeEnd: true }), radomeMat));
  const pitot = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.022, 0.68, 6), chromeMat);
  pitot.rotation.x = Math.PI / 2;
  pitot.position.set(0, -0.06, 10.68);
  jet.add(pitot);

  for (const s of [-1, 1]) {
    const nacStations = [
      { z: -6.52, hw: 0.68, top: 0.66, bot: 0.62, cy: -0.05 },
      { z: -5.10, hw: 0.74, top: 0.76, bot: 0.66, cy: -0.04, topFlat: 0.2 },
      { z: -2.20, hw: 0.78, top: 0.80, bot: 0.68, cy: -0.03 },
      { z:  0.80, hw: 0.62, top: 0.62, bot: 0.56, cy: -0.06 }
    ];
    const nacMesh = new THREE.Mesh(createLoftedGeometry(nacStations, 20, { closeStart: false, closeEnd: true }), bodyMat);
    nacMesh.position.x = s * 0.72;
    jet.add(nacMesh);
  }

  for (const s of [-1, 1]) {
    const intakeOuter = [
      { z: 0.15, hw: 0.44, top: 0.42, bot: 0.36, cy: -0.10, chine: 0.32, flatBot: 0.4 },
      { z: 2.35, hw: 0.46, top: 0.44, bot: 0.38, cy: -0.08, chine: 0.45, flatBot: 0.5 },
      { z: 3.92, hw: 0.42, top: 0.40, bot: 0.36, cy: -0.08, chine: 0.55, flatBot: 0.6 }
    ];
    const intake = new THREE.Mesh(createLoftedGeometry(intakeOuter, 16, { closeStart: true, closeEnd: false }), wingMat);
    intake.position.x = s * 1.28;
    intake.rotation.y = s * 0.04;
    jet.add(intake);

    const inletRim = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.78, 0.18), darkMetal);
    inletRim.position.set(s * 1.29, -0.08, 3.90);
    inletRim.rotation.x = 0.24;
    inletRim.rotation.y = s * 0.22;
    jet.add(inletRim);

    const inletDark = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.62, 0.14), ductDarkMat);
    inletDark.position.set(s * 1.28, -0.08, 3.94);
    inletDark.rotation.x = 0.24;
    inletDark.rotation.y = s * 0.22;
    jet.add(inletDark);

    const splitter = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.68, 1.35), darkMetal);
    splitter.position.set(s * 0.90, -0.08, 3.45);
    jet.add(splitter);

    const portBlister = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 1.4, 8), darkMetal);
    portBlister.rotation.x = Math.PI / 2;
    portBlister.position.set(s * 1.15, -0.15, 2.35);
    jet.add(portBlister);
  }

  const consoleTex = createJetConsoleTexture();
  const cockpitMat = material(0x161a21, { roughness: 0.82, metalness: 0.22 });
  const consolePanelMat = material(0xffffff, {
    map: consoleTex,
    emissive: 0x0b1614,
    emissiveMap: consoleTex,
    emissiveIntensity: 0.48,
    roughness: 0.62,
    metalness: 0.28
  });
  const harnessMat = material(0x2d3632, { roughness: 0.92, metalness: 0.05 });

  const cockpitGroup = new THREE.Group();
  const tubFloor = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.24, 2.65), ductDarkMat);
  tubFloor.position.set(0, 0.34, 2.75);
  cockpitGroup.add(tubFloor);

  for (const s of [-1, 1]) {
    const consoleMesh = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 1.95), cockpitMat);
    consoleMesh.position.set(s * 0.42, 0.56, 2.86);
    cockpitGroup.add(consoleMesh);

    const switchDeck = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 1.55), consolePanelMat);
    switchDeck.position.set(s * 0.41, 0.708, 2.94);
    switchDeck.rotation.x = -Math.PI / 2;
    switchDeck.rotation.z = s > 0 ? Math.PI : 0;
    cockpitGroup.add(switchDeck);

    const sillWall = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.20, 2.25), cockpitMat);
    sillWall.position.set(s * 0.52, 0.74, 2.88);
    cockpitGroup.add(sillWall);

    const sideRail = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 1.95), darkMetal);
    sideRail.position.set(s * 0.50, 0.85, 2.92);
    cockpitGroup.add(sideRail);
  }

  const seatPan = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 0.50), cockpitMat);
  seatPan.position.set(0, 0.47, 2.48);
  cockpitGroup.add(seatPan);
  for (const s of [-1, 1]) {
    const bolster = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.24, 0.48), darkMetal);
    bolster.position.set(s * 0.22, 0.56, 2.46);
    cockpitGroup.add(bolster);
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.72, 0.04), harnessMat);
    strap.position.set(s * 0.11, 0.82, 2.34);
    strap.rotation.x = -0.26;
    cockpitGroup.add(strap);
    const breaker = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.10, 0.06), darkMetal);
    breaker.position.set(s * 0.16, 1.32, 2.08);
    cockpitGroup.add(breaker);
  }
  const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.78, 0.18), cockpitMat);
  seatBack.position.set(0, 0.80, 2.24);
  seatBack.rotation.x = -0.26;
  cockpitGroup.add(seatBack);
  const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.26, 0.22), oliveMat);
  headrest.position.set(0, 1.18, 2.12);
  headrest.rotation.x = -0.20;
  cockpitGroup.add(headrest);
  const ejectPull = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.016, 6, 12), bandYellow);
  ejectPull.position.set(0, 0.56, 2.74);
  cockpitGroup.add(ejectPull);

  const coaming = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.12, 0.74), cockpitMat);
  coaming.position.set(0, 0.94, 3.68);
  coaming.rotation.x = 0.08;
  cockpitGroup.add(coaming);
  const coamingLip = new THREE.Mesh(new THREE.CylinderGeometry(0.49, 0.52, 0.62, 16, 1, false, 0, Math.PI), cockpitMat);
  coamingLip.rotation.z = Math.PI / 2;
  coamingLip.rotation.y = Math.PI / 2;
  coamingLip.scale.set(1, 0.22, 1);
  coamingLip.position.set(0, 0.92, 3.64);
  cockpitGroup.add(coamingLip);

  const stickBoot = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.08, 10), ductDarkMat);
  stickBoot.position.set(0, 0.48, 3.08);
  cockpitGroup.add(stickBoot);
  const stickPivot = new THREE.Group();
  stickPivot.position.set(0, 0.50, 3.08);
  stickPivot.rotation.x = -0.10;
  const stickShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.24, 8), darkMetal);
  stickShaft.position.y = 0.12;
  stickPivot.add(stickShaft);
  const stickGrip = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.10, 0.056), cockpitMat);
  stickGrip.position.set(0, 0.25, 0.008);
  stickGrip.rotation.x = 0.16;
  stickPivot.add(stickGrip);
  const stickTrigger = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.036, 0.018), accentRed);
  stickTrigger.position.set(0, 0.24, 0.042);
  stickPivot.add(stickTrigger);
  const stickHat = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.016, 8), bandYellow);
  stickHat.position.set(0, 0.305, 0.002);
  stickPivot.add(stickHat);
  cockpitGroup.add(stickPivot);
  jet.userData.cockpitStick = stickPivot;

  const thrBase = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.06, 0.32), cockpitMat);
  thrBase.position.set(0.36, 0.72, 3.08);
  cockpitGroup.add(thrBase);
  const throttleGroup = new THREE.Group();
  throttleGroup.position.set(0.36, 0.78, 3.00);
  throttleGroup.userData.baseZ = 3.00;
  const thrArm = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.10, 0.04), darkMetal);
  thrArm.position.y = -0.02;
  throttleGroup.add(thrArm);
  const thrGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.11, 10), cockpitMat);
  thrGrip.rotation.z = Math.PI / 2;
  thrGrip.position.y = 0.035;
  throttleGroup.add(thrGrip);
  const thrBtn = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.016, 0.02), basic(0x38bdf8));
  thrBtn.position.set(-0.02, 0.056, 0.01);
  throttleGroup.add(thrBtn);
  cockpitGroup.add(throttleGroup);
  jet.userData.cockpitThrottle = throttleGroup;

  const bow = new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.022, 8, 28, Math.PI), cockpitMat);
  bow.position.set(0, 0.70, 3.66);
  bow.scale.set(1.0, 1.16, 1.0);
  cockpitGroup.add(bow);
  const mirrorBar = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.02, 0.025), darkMetal);
  mirrorBar.position.set(0, 1.22, 3.62);
  cockpitGroup.add(mirrorBar);
  for (const mx of [-0.09, 0.09]) {
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.032, 0.012), chromeMat);
    mirror.position.set(mx, 1.205, 3.605);
    cockpitGroup.add(mirror);
  }

  jet.add(cockpitGroup);

  // Lower the instrument coaming beneath the pilot's forward sightline.
  cockpitGroup.position.y = -0.30;

  const canGroup = new THREE.Group();
  const canStations = [
    { z: 0.25, hw: 0.42, top: 0.20, bot: 0.02, cy: 0.84 },
    { z: 1.45, hw: 0.56, top: 0.56, bot: 0.02, cy: 0.74 },
    { z: 2.75, hw: 0.58, top: 0.74, bot: 0.02, cy: 0.70 },
    { z: 3.95, hw: 0.48, top: 0.60, bot: 0.02, cy: 0.66 },
    { z: 4.92, hw: 0.26, top: 0.18, bot: 0.02, cy: 0.60 }
  ];
  const canMesh = new THREE.Mesh(createLoftedGeometry(canStations, 24, { closeStart: true, closeEnd: true }), glassMat);
  canGroup.add(canMesh);
  // Use the same curved canopy surface from inside the cockpit.
  const pilotGlass = new THREE.Group();
  const pilotGlassMat = glassMat.clone();
  pilotGlassMat.opacity = 0.20;
  const innerCanopy = new THREE.Mesh(canMesh.geometry, pilotGlassMat);
  pilotGlass.add(innerCanopy);
  const canopyFrameMat = material(0x403b31, { roughness: 0.55, metalness: 0.45 });
  const framePoints = [];
  for (let i = 0; i <= 24; i++) {
    const a = Math.PI * i / 24;
    framePoints.push(new THREE.Vector3(0.34 * Math.cos(a), 0.62 + 0.28 * Math.sin(a), 4.65));
  }
  const frameCurve = new THREE.CatmullRomCurve3(framePoints);
  pilotGlass.add(new THREE.Mesh(new THREE.TubeGeometry(frameCurve, 32, 0.012, 6, false), canopyFrameMat));
  pilotGlass.visible = false;
  jet.add(pilotGlass);
  jet.userData.pilotGlass = pilotGlass;
  const canSill = new THREE.Mesh(createLoftedGeometry([
    { z: 0.35, hw: 0.48, top: 0.10, bot: 0.06, cy: 0.80 },
    { z: 2.75, hw: 0.61, top: 0.08, bot: 0.08, cy: 0.69 },
    { z: 4.86, hw: 0.29, top: 0.07, bot: 0.05, cy: 0.59 }
  ], 18, { closeStart: false, closeEnd: false }), darkMetal);
  canGroup.add(canSill);
  jet.add(canGroup);
  jet.userData.can = canGroup;

  const missileGeoBody = new THREE.CylinderGeometry(0.085, 0.085, 2.75, 10);
  missileGeoBody.rotateX(Math.PI / 2);
  const missileGeoCone = new THREE.ConeGeometry(0.085, 0.44, 10);
  missileGeoCone.rotateX(Math.PI / 2);
  const finTabGeo = new THREE.BoxGeometry(0.32, 0.022, 0.28);
  const railGeo = new THREE.BoxGeometry(0.11, 0.14, 3.0);

  for (const s of [-1, 1]) {
    const wingGeo = createAirfoilPanel([
      { le: [s * 1.18, -0.02, 4.10], te: [s * 1.18, -0.02, -4.65], up: [0, 1, 0], thick: 0.058, camber: 0.012 },
      { le: [s * 2.25, -0.08, 1.95], te: [s * 2.25, -0.08, -4.45], up: [0, 1, 0], thick: 0.062, camber: 0.012 },
      { le: [s * 6.18, -0.14, -2.05], te: [s * 6.18, -0.14, -4.05], up: [0, 1, 0], thick: 0.048, camber: 0.008 }
    ], 14);
    const wing = new THREE.Mesh(wingGeo, wingMat);
    jet.add(wing);
    (jet.userData.wingParts ??= {})[s] = [wing];

    const hinge = new THREE.Group();
    hinge.position.set(s * 4.2, -0.10, -3.72);
    hinge.rotation.y = s * 0.10;
    const flap = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.055, 0.65), wingMat);
    flap.position.z = -0.30;
    hinge.add(flap);
    jet.add(hinge);
    jet.userData.wingParts[s].push(hinge);
    (jet.userData.flapHinges ??= []).push({ hinge, side: s });

    const stabGeo = createAirfoilPanel([
      { le: [s * 1.18, -0.05, -4.40], te: [s * 1.18, -0.05, -7.20], up: [0, 1, 0], thick: 0.045, camber: 0 },
      { le: [s * 4.02, -0.10, -6.20], te: [s * 4.02, -0.10, -7.28], up: [0, 1, 0], thick: 0.040, camber: 0 }
    ], 10);
    jet.add(new THREE.Mesh(stabGeo, wingMat));

    const finGroup = new THREE.Group();
    finGroup.position.set(s * 1.24, 0.34, 0);
    finGroup.rotation.z = -s * 0.46;      
    const finGeo = createAirfoilPanel([
      { le: [0, 0, -3.25], te: [0, 0, -6.70], up: [s, 0, 0], thick: 0.052, camber: 0 },
      { le: [0, 2.75, -5.28], te: [0, 2.75, -6.92], up: [s, 0, 0], thick: 0.042, camber: 0 }
    ], 10);
    finGroup.add(new THREE.Mesh(finGeo, tailMat));

    const flashBand = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.38, 1.56), accentRed);
    flashBand.position.set(0, 2.24, -6.02);
    finGroup.add(flashBand);

    const slimeTail = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.14, 0.62), slimeLightMat);
    slimeTail.position.set(s * 0.06, 1.92, -6.00);
    finGroup.add(slimeTail);

    const tipBeacon = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.22), basic(0xff2a2a));
    tipBeacon.position.set(0, 2.82, -6.10);
    finGroup.add(tipBeacon);
    beaconMeshes.push(tipBeacon);
    jet.add(finGroup);

    const strake = new THREE.Mesh(createAirfoilPanel([
      { le: [s * 1.18, -0.45, -4.10], te: [s * 1.18, -0.45, -6.30], up: [s, 0, 0], thick: 0.05 },
      { le: [s * 1.38, -0.92, -5.05], te: [s * 1.38, -0.92, -6.35], up: [s, 0, 0], thick: 0.04 }
    ], 6), darkMetal);
    jet.add(strake);

    const rail = new THREE.Mesh(railGeo, darkMetal);
    rail.position.set(s * 6.20, -0.14, -2.95);
    jet.add(rail);

    const aam = new THREE.Group();
    aam.position.set(s * 6.32, -0.14, -2.55);
    aam.add(new THREE.Mesh(missileGeoBody, missileBodyMat));
    const seeker = new THREE.Mesh(missileGeoCone, seekerMat);
    seeker.position.z = 1.59;
    aam.add(seeker);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.088, 0.14, 10), bandYellow);
    band.rotation.x = Math.PI / 2; band.position.z = 0.85;
    aam.add(band);
    for (const ang of [0, Math.PI / 2]) {
      const cf = new THREE.Mesh(finTabGeo, darkMetal);
      cf.position.z = 1.05; cf.rotation.z = ang; aam.add(cf);
      const tf = new THREE.Mesh(finTabGeo, darkMetal);
      tf.scale.set(1.3, 1, 1.3); tf.position.z = -1.18; tf.rotation.z = ang; aam.add(tf);
    }
    jet.add(aam);
    jet.userData.wingParts[s].push(aam);

    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.42, 2.2), wingMat);
    pylon.position.set(s * 2.95, -0.34, -0.95);
    jet.add(pylon);
    jet.userData.wingParts[s].push(pylon);
    const tankGeo = createLoftedGeometry([
      { z: -2.95, hw: 0.04, top: 0.04, bot: 0.04 },
      { z: -2.10, hw: 0.28, top: 0.28, bot: 0.28 },
      { z:  0.10, hw: 0.28, top: 0.28, bot: 0.28 },
      { z:  1.15, hw: 0.03, top: 0.03, bot: 0.03 }
    ], 14, { closeStart: true, closeEnd: true });
    const tank = new THREE.Mesh(tankGeo, missileBodyMat);
    tank.position.set(s * 2.95, -0.68, 0);
    jet.add(tank);
    jet.userData.wingParts[s].push(tank);

    const nav = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 6), basic(s > 0 ? 0xff2626 : 0x22c55e));
    nav.position.set(s * 6.22, -0.06, -1.75);
    jet.add(nav);
    jet.userData.wingParts[s].push(nav);

    const nzGroup = new THREE.Group();
    nzGroup.position.set(s * 0.72, -0.05, -6.50);

    const shroud = new THREE.Mesh(new THREE.CylinderGeometry(0.66, 0.60, 0.90, 20), nozzleMat);
    shroud.rotation.x = Math.PI / 2;
    shroud.position.z = -0.32;
    nzGroup.add(shroud);

    const petalGeo = new THREE.BoxGeometry(0.20, 0.055, 0.88);
    for (let p = 0; p < 16; p++) {
      const ang = (p / 16) * Math.PI * 2;
      const pv = new THREE.Group();
      pv.rotation.z = ang;
      const petal = new THREE.Mesh(petalGeo, p % 2 === 0 ? nozzleMat : darkMetal);
      petal.position.set(0, 0.56, -0.58);
      petal.rotation.x = -0.14;
      pv.add(petal);
      nzGroup.add(pv);
    }

    const liner = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.42, 0.95, 16, 1, true), ductDarkMat);
    liner.rotation.x = Math.PI / 2;
    liner.position.z = -0.45;
    nzGroup.add(liner);

    const flameHolder = new THREE.Mesh(new THREE.TorusGeometry(0.30, 0.045, 8, 16), abGlowMat);
    flameHolder.position.z = -0.55;
    nzGroup.add(flameHolder);
    const coreGlow = new THREE.Mesh(new THREE.CircleGeometry(0.24, 14), abGlowMat);
    coreGlow.rotation.y = Math.PI;
    coreGlow.position.z = -0.62;
    nzGroup.add(coreGlow);

    jet.add(nzGroup);
    const exhaust = createPlume(true);
    exhaust.position.set(s * 0.72, -0.05, -7.45);
    jet.add(exhaust);
    (jet.userData.exhausts ??= []).push(exhaust);
  }

  const gpsDome = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), darkMetal);
  gpsDome.scale.set(0.85, 0.45, 1.35);
  gpsDome.position.set(0, 0.90, -0.55);
  jet.add(gpsDome);
  const vhfBlade = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.24, 0.34), darkMetal);
  vhfBlade.position.set(0, 0.96, -2.0);
  vhfBlade.rotation.x = -0.35;
  jet.add(vhfBlade);
  for (const s of [-1, 1]) {
    const fSlime = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.08, 0.56), slimeLightMat);
    fSlime.position.set(s * 0.96, 0.24, 4.90);
    jet.add(fSlime);
  }

  const gear = new THREE.Group();
  jet.add(gear);
  jet.userData.gear = gear;

  const nStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.92, 10), chromeMat);
  nStrut.position.set(0, -0.82, 4.55);
  gear.add(nStrut);
  const nBrace = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.85, 6), darkMetal);
  nBrace.position.set(0, -0.78, 4.18); nBrace.rotation.x = 0.65;
  gear.add(nBrace);
  const nWheel = createWheelAssembly(0.32, 0.22, tireMat, hubMat, darkMetal);
  nWheel.position.set(0, -GEAR + 0.32, 4.55);
  gear.add(nWheel);
  const taxiLamp = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.10, 0.06), taxiLightMat);
  taxiLamp.position.set(0, -0.78, 4.65);
  gear.add(taxiLamp);
  const noseDoor = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.58, 1.35), wingMat);
  noseDoor.position.set(0.34, -0.68, 4.45);
  gear.add(noseDoor);

  for (const s of [-1, 1]) {
    const mx = s * 1.68, mz = -1.35;
    const outer = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.07, 0.65, 10), hubMat);
    outer.position.set(mx, -0.72, mz);
    gear.add(outer);
    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.58, 10), chromeMat);
    piston.position.set(mx, -1.04, mz);
    gear.add(piston);
    const drag = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.15, 6), darkMetal);
    drag.position.set(mx - s * 0.24, -0.78, mz + 0.32);
    drag.rotation.x = -0.45; drag.rotation.z = s * 0.32;
    gear.add(drag);
    const mw = createWheelAssembly(0.41, 0.28, tireMat, hubMat, darkMetal);
    mw.position.set(mx, -GEAR + 0.41, mz);
    gear.add(mw);
    const mDoor = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.72, 1.50), wingMat);
    mDoor.position.set(mx + s * 0.28, -0.72, mz);
    gear.add(mDoor);
  }

  const rack = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 2.35), darkMetal);
  rack.position.set(0, -0.74, 0.6);
  jet.add(rack);

  const bombMount = new THREE.Group();
  bombMount.position.set(0, -1.05, 0.6);
  jet.add(bombMount);
  jet.userData.bomb = bombMount;

  const bombBodyGeo = createLoftedGeometry([
    { z: -1.45, hw: 0.14, top: 0.14, bot: 0.14 },
    { z: -0.75, hw: 0.34, top: 0.34, bot: 0.34 },
    { z:  0.85, hw: 0.34, top: 0.34, bot: 0.34 },
    { z:  1.80, hw: 0.04, top: 0.04, bot: 0.04 }
  ], 16, { closeStart: true, closeEnd: true });
  bombMount.add(new THREE.Mesh(bombBodyGeo, oliveMat));
  const nukeBand = new THREE.Mesh(new THREE.CylinderGeometry(0.346, 0.346, 0.18, 16), bandYellow);
  nukeBand.rotation.x = Math.PI / 2; nukeBand.position.z = 0.62;
  bombMount.add(nukeBand);
  for (const ang of [Math.PI / 4, (3 * Math.PI) / 4]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.04, 0.56), oliveMat);
    fin.position.z = -1.16; fin.rotation.z = ang;
    bombMount.add(fin);
  }

  const muzzleMat = basic(0xffd24a, { transparent: true, opacity: 0.92 });
  const muzzleGeo = new THREE.SphereGeometry(0.3, 8, 6);
  jet.userData.muzzle = [];
  for (const x of [-1.15, 1.15]) {
    const m = new THREE.Mesh(muzzleGeo, muzzleMat);
    m.position.set(x, -0.15, 2.9);
    m.visible = false;
    jet.add(m);
    jet.userData.muzzle.push(m);
  }

  const whiteTex = getSolidWhiteTex();
  const snapshotMat = (mat, hasMaps, goldOpts) => ({
    mat,
    hasMaps,
    origColor: mat.color.getHex(),
    origMap: mat.map || null,
    origEmissive: mat.emissive ? mat.emissive.getHex() : 0x000000,
    origEmissiveIntensity: mat.emissiveIntensity ?? 1,
    origMetalness: mat.metalness,
    origRoughness: mat.roughness,
    origMetalnessMap: mat.metalnessMap || null,
    origRoughnessMap: mat.roughnessMap || null,
    origEnvMapIntensity: mat.envMapIntensity ?? 1,
    gold: goldOpts
  });
  jet.userData.whiteTex = whiteTex;
  jet.userData.abGlowMat = abGlowMat;
  jet.userData.paintMats = [
    snapshotMat(bodyMat, true, { color: 0xffcf40, emissive: 0x3b2600, emissiveIntensity: 0.22, metalness: 1.0, roughness: 0.16, envMapIntensity: 2.15 }),
    snapshotMat(wingMat, true, { color: 0xf4be2a, emissive: 0x332000, emissiveIntensity: 0.18, metalness: 1.0, roughness: 0.18, envMapIntensity: 2.0 }),
    snapshotMat(tailMat, true, { color: 0xf8c630, emissive: 0x332000, emissiveIntensity: 0.18, metalness: 1.0, roughness: 0.18, envMapIntensity: 2.0 }),
    snapshotMat(accentRed, false, { color: 0xffa800, emissive: 0x3d2200, emissiveIntensity: 0.2, metalness: 0.96, roughness: 0.18, envMapIntensity: 1.95 }),
    snapshotMat(radomeMat, false, { color: 0xe6ad1e, emissive: 0x261800, emissiveIntensity: 0.14, metalness: 0.96, roughness: 0.22, envMapIntensity: 1.9 }),
    snapshotMat(darkMetal, true, { color: 0xa67c1e, emissive: 0x1e1400, emissiveIntensity: 0.12, metalness: 1.0, roughness: 0.22, envMapIntensity: 1.8 }),
    snapshotMat(missileBodyMat, false, { color: 0xffe48a, emissive: 0x2e2100, emissiveIntensity: 0.14, metalness: 0.96, roughness: 0.16, envMapIntensity: 2.0 }),
    snapshotMat(glassMat, false, { color: 0x38bdf8, emissive: 0x082f49, emissiveIntensity: 0.30, metalness: 0.35, roughness: 0.04, envMapIntensity: 2.2 })
  ];
  jet.userData.flameBlades = bladesList;
  scene.add(jet);

  // Keep the procedural jet flyable during loading and on asset failure.
  const root = jet;
  new GLTFLoader().load('assets/models/vehicles/fighter.glb', ({ scene: model }) => {
    if (jet !== root) {
      disposeObjectTree(model);
      return;
    }
    const rig = rigFighter(model);
    const data = root.userData;
    const retained = new Set([rack, bombMount, cockpitGroup, ...data.exhausts, ...data.muzzle]);
    const old = new THREE.Group();
    for (const child of [...root.children]) {
      if (!retained.has(child)) old.add(child);
    }
    disposeObjectTree(old);
    root.add(model);
    data.fighter = rig;
    data.wingParts = rig.wings;
    data.can = rig.canopy;
    data.cockpitInterior = cockpitGroup;
    cockpitGroup.visible = false;
    cockpitGroup.scale.set(0.7, 0.82, 0.85);
    cockpitGroup.position.set(0, 0.13, 0.96);
    delete data.gear;
    delete data.flapHinges;
    data.pilotGlass = rig.canopy.clone();
    data.pilotGlass.material = rig.canopy.material.clone();
    data.pilotGlass.material.opacity = 0.14;
    data.pilotGlass.visible = false;
    model.add(data.pilotGlass);

    const paint = rig.hull.material;
    data.fighterTextures = new Set([paint.map, paint.normalMap, paint.roughnessMap, paint.metalnessMap]);
    paint.envMap = localEnv;
    const glass = rig.canopy.material;
    glass.envMap = localEnv;
    data.paintMats = [
      snapshotMat(paint, true, data.paintMats[0].gold),
      snapshotMat(glass, false, data.paintMats.at(-1).gold)
    ];
    for (const [i, plume] of data.exhausts.entries()) {
      const side = i ? 1 : -1;
      plume.position.set(side * 0.408, 0.445, -6.53);
      plume.scale.set(0.72, 0.72, 1);
      const glow = new THREE.Mesh(new THREE.CircleGeometry(0.19, 18), abGlowMat);
      glow.position.set(side * 0.408, 0.445, -6.17);
      root.add(glow);
      const light = new THREE.Mesh(new THREE.SphereGeometry(0.05, 6, 4), basic(side > 0 ? 0xff2626 : 0x22c55e));
      light.position.set(side * 5.2, 0.43, -2.64);
      root.add(light);
      rig.wings[side].push(light);
    }
    rack.position.y = -0.58;
    bombMount.position.y = -0.94;
    setJetGold(goldJetActive, false, false);
  }, undefined, error => console.warn('Using fallback strike jet', error));
}

function buildBoeing() {
  initFlameTextures();
  boeing = new THREE.Group();
  const bladesList = [];
  const fanGroups = [];
  const scratch = getMetalScratchTex();
  const fuseTex = createBoeingFuselageTextures();
  const tailTex = createBoeingTailTexture();
  const wingTex = createBoeingWingTexture();
  const localEnv = scene.environment ? null : getGoldEnvMap();

  const fuseMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: fuseTex.map,
    bumpMap: fuseTex.bumpMap,
    bumpScale: 0.025,
    metalness: 0.20,
    roughness: 0.24,
    clearcoat: 0.85,
    clearcoatRoughness: 0.08,
    envMap: localEnv,
    envMapIntensity: 1.05
  });
  const whiteGloss = new THREE.MeshPhysicalMaterial({
    color: 0xf4f6f9,
    metalness: 0.22,
    roughness: 0.26,
    clearcoat: 0.78,
    clearcoatRoughness: 0.10,
    envMap: localEnv,
    envMapIntensity: 0.95
  });
  const wingMat = material(0xffffff, {
    map: wingTex,
    metalness: 0.42,
    roughness: 0.34,
    envMap: localEnv,
    envMapIntensity: 0.9
  });
  const tailMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: tailTex,
    metalness: 0.26,
    roughness: 0.28,
    clearcoat: 0.7,
    clearcoatRoughness: 0.12,
    envMap: localEnv,
    envMapIntensity: 0.95
  });
  const liveryBlue = new THREE.MeshPhysicalMaterial({
    color: 0x0e3c8c,
    metalness: 0.32,
    roughness: 0.26,
    clearcoat: 0.82,
    clearcoatRoughness: 0.10,
    envMap: localEnv,
    envMapIntensity: 1.0
  });
  const silverMat = material(0xcfd8e3, {
    metalness: 0.88,
    roughness: 0.20,
    roughnessMap: scratch,
    envMap: localEnv,
    envMapIntensity: 1.25
  });
  const chromeMat = material(0xe6ecf2, {
    metalness: 0.96,
    roughness: 0.12,
    envMap: localEnv,
    envMapIntensity: 1.4
  });
  const darkMetal = material(0x232830, {
    metalness: 0.82,
    roughness: 0.30,
    envMap: localEnv,
    envMapIntensity: 0.9
  });
  const ductDarkMat = material(0x101318, { metalness: 0.25, roughness: 0.88 });
  const tireMat = material(0x16181c, { metalness: 0.06, roughness: 0.92 });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b1c30,
    metalness: 0.78,
    roughness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    emissive: 0x05101d,
    emissiveIntensity: 0.35,
    envMap: localEnv,
    envMapIntensity: 1.75
  });
  const bezelMat = material(0x9aa6b4, { metalness: 0.75, roughness: 0.32, envMap: localEnv, envMapIntensity: 0.95 });

  const hullStations = [
    { z: -16.20, hw: 0.26, top: 0.26, bot: 0.22, cy:  0.62 },
    { z: -14.80, hw: 0.68, top: 0.72, bot: 0.56, cy:  0.54 },
    { z: -12.60, hw: 1.24, top: 1.28, bot: 1.02, cy:  0.42 },
    { z:  -9.40, hw: 1.78, top: 1.80, bot: 1.70, cy:  0.29 },
    { z:  -6.50, hw: 1.88, top: 1.88, bot: 1.88, cy:  0.28 },
    { z:   6.80, hw: 1.88, top: 1.88, bot: 1.88, cy:  0.28 },
    { z:   8.40, hw: 1.82, top: 1.82, bot: 1.82, cy:  0.28 },
    { z:   9.80, hw: 1.62, top: 1.62, bot: 1.56, cy:  0.24 },
    { z:  11.40, hw: 1.26, top: 1.22, bot: 1.24, cy:  0.14 },
    { z:  12.85, hw: 0.84, top: 0.76, bot: 0.84, cy: -0.04 },
    { z:  13.85, hw: 0.42, top: 0.36, bot: 0.42, cy: -0.14 },
    { z:  14.35, hw: 0.06, top: 0.06, bot: 0.06, cy: -0.16 }
  ];
  boeing.add(new THREE.Mesh(createLoftedGeometry(hullStations, 36, { closeStart: true, closeEnd: true }), fuseMat));

  const bellyCanoe = createLoftedGeometry([
    { z: -5.40, hw: 0.55, top: 0.25, bot: 0.22, cy: -1.42 },
    { z: -2.40, hw: 1.66, top: 0.62, bot: 0.36, cy: -1.36, flatBot: 0.55 },
    { z:  1.80, hw: 1.68, top: 0.62, bot: 0.36, cy: -1.36, flatBot: 0.55 },
    { z:  4.60, hw: 0.65, top: 0.28, bot: 0.24, cy: -1.42 }
  ], 18, { closeStart: true, closeEnd: true });
  boeing.add(new THREE.Mesh(bellyCanoe, whiteGloss));

  const apu = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.42, 12), darkMetal);
  apu.rotation.x = Math.PI / 2;
  apu.position.set(0, 0.62, -16.25);
  boeing.add(apu);

  const satcom = new THREE.Mesh(new THREE.SphereGeometry(0.54, 14, 10), whiteGloss);
  satcom.scale.set(0.75, 0.40, 2.35);
  satcom.position.set(0, 2.18, 1.8);
  boeing.add(satcom);
  const vhfTop = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 0.48), whiteGloss);
  vhfTop.position.set(0, 2.28, 5.4); vhfTop.rotation.x = -0.35;
  boeing.add(vhfTop);
  const topBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), basic(0xff2020));
  topBeacon.position.set(0, 2.20, -1.6);
  const botBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), basic(0xff2020));
  botBeacon.position.set(0, -1.78, -0.4);
  boeing.add(topBeacon, botBeacon);
  beaconMeshes.push(topBeacon, botBeacon);

  const cockpitGroup = new THREE.Group();
  const paneSpecs = [
    { x: -0.32, y: 1.32, z: 11.42, rx: 0.42, ry: -0.26, w: 0.56, h: 0.40 },
    { x:  0.32, y: 1.32, z: 11.42, rx: 0.42, ry:  0.26, w: 0.56, h: 0.40 },
    { x: -0.82, y: 1.24, z: 11.02, rx: 0.30, ry: -0.78, w: 0.58, h: 0.38 },
    { x:  0.82, y: 1.24, z: 11.02, rx: 0.30, ry:  0.78, w: 0.58, h: 0.38 },
    { x: -1.14, y: 1.16, z: 10.46, rx: 0.16, ry: -1.24, w: 0.54, h: 0.36 },
    { x:  1.14, y: 1.16, z: 10.46, rx: 0.16, ry:  1.24, w: 0.54, h: 0.36 }
  ];
  for (const ps of paneSpecs) {
    const pWrap = new THREE.Group();
    pWrap.position.set(ps.x, ps.y, ps.z);
    pWrap.rotation.set(ps.rx, ps.ry, 0);
    pWrap.add(new THREE.Mesh(new THREE.BoxGeometry(ps.w + 0.06, ps.h + 0.06, 0.06), silverMat));
    const pane = new THREE.Mesh(new THREE.BoxGeometry(ps.w, ps.h, 0.08), glassMat);
    pane.position.z = 0.015;
    pWrap.add(pane);
    cockpitGroup.add(pWrap);
  }
  for (const s of [-1, 1]) {
    const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.024, 0.03), darkMetal);
    wiper.position.set(s * 0.28, 1.18, 11.66);
    wiper.rotation.z = s * 0.14;
    cockpitGroup.add(wiper);
  }
  boeing.userData.can = cockpitGroup;
  boeing.add(cockpitGroup);

  const boeingInterior = new THREE.Group();
  boeingInterior.visible = false;
  const boeingDashMat = material(0x181c23, { roughness: 0.85, metalness: 0.18 });
  const boeingScreenTex = createBoeingCockpitTexture();

  const bDashGroup = new THREE.Group();
  bDashGroup.position.set(0, 1.72, 10.42);
  bDashGroup.rotation.set(0.20, Math.PI, 0);
  const bHousing = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.42, 0.34), boeingDashMat);
  bHousing.position.set(0, 0, -0.17);
  bDashGroup.add(bHousing);
  const bScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(1.76, 0.34),
    basic(0xffffff, { map: boeingScreenTex })
  );
  bScreen.position.set(0, 0.01, 0.008);
  bDashGroup.add(bScreen);
  for (const dx of [-0.88, -0.295, 0.295, 0.88]) {
    const div = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.38, 0.02), boeingDashMat);
    div.position.set(dx, 0.01, 0.014);
    bDashGroup.add(div);
  }
  const bBrow = new THREE.Mesh(new THREE.BoxGeometry(2.06, 0.08, 0.56), boeingDashMat);
  bBrow.position.set(0, 0.23, -0.14);
  bDashGroup.add(bBrow);
  for (let k = -4; k <= 4; k++) {
    const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.024, 10), silverMat);
    knob.rotation.x = Math.PI / 2;
    knob.position.set(k * 0.12, 0.225, 0.145);
    bDashGroup.add(knob);
  }
  boeingInterior.add(bDashGroup);

  const cPillar = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.88, 0.05), boeingDashMat);
  cPillar.position.set(0, 2.26, 10.48);
  cPillar.rotation.x = -0.34;
  boeingInterior.add(cPillar);
  for (const s of [-1, 1]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.90, 0.06), boeingDashMat);
    pillar.position.set(s * 0.68, 2.24, 10.36);
    pillar.rotation.set(-0.30, s * 0.30, -s * 0.12);
    boeingInterior.add(pillar);
  }
  const browTop = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.10, 0.28), boeingDashMat);
  browTop.position.set(0, 2.60, 10.16);
  boeingInterior.add(browTop);

  const ped = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.26, 0.58), boeingDashMat);
  ped.position.set(-0.34, 1.50, 10.12);
  boeingInterior.add(ped);
  const bThr = new THREE.Group();
  bThr.position.set(-0.34, 1.66, 10.06);
  bThr.userData.baseZ = 10.06;
  for (const lx of [-0.045, 0.045]) {
    const stem = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.12, 0.028), chromeMat);
    stem.position.set(lx, -0.02, 0);
    bThr.add(stem);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.065, 10), whiteGloss);
    cap.rotation.z = Math.PI / 2;
    cap.position.set(lx, 0.045, 0);
    bThr.add(cap);
  }
  boeingInterior.add(bThr);
  boeing.userData.cockpitThrottle = bThr;

  const yokeCol = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, 0.28, 10), boeingDashMat);
  yokeCol.position.set(0, 1.46, 10.16);
  boeingInterior.add(yokeCol);
  const yoke = new THREE.Group();
  yoke.position.set(0, 1.59, 10.12);
  yoke.userData.baseZ = 10.12;
  const yokeBar = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.035, 0.035), boeingDashMat);
  yoke.add(yokeBar);
  for (const sx of [-0.15, 0.15]) {
    const horn = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.14, 0.038), boeingDashMat);
    horn.position.set(sx, 0.055, 0);
    yoke.add(horn);
  }
  boeingInterior.add(yoke);
  boeing.userData.cockpitYoke = yoke;

  boeing.add(boeingInterior);
  boeing.userData.cockpitInterior = boeingInterior;

  const winCount = 2 * 19;
  const bezelGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.035, 10);
  bezelGeo.rotateZ(Math.PI / 2);
  bezelGeo.scale(1, 1.24, 0.80);
  const paneGeo = new THREE.CylinderGeometry(0.125, 0.125, 0.045, 10);
  paneGeo.rotateZ(Math.PI / 2);
  paneGeo.scale(1, 1.20, 0.76);
  const bezels = new THREE.InstancedMesh(bezelGeo, bezelMat, winCount);
  const panes = new THREE.InstancedMesh(paneGeo, glassMat, winCount);
  const wm = new THREE.Matrix4(), wp = new THREE.Vector3(), wq = new THREE.Quaternion(), ws = new THREE.Vector3(1, 1, 1);
  const yOff = 0.56;
  const wRad = Math.sqrt(1.88 * 1.88 - yOff * yOff);
  const tilt = Math.atan2(yOff, wRad);
  let wIdx = 0;
  for (let i = 0; i < 19; i++) {
    const wz = -7.6 + i * 0.82;
    for (const s of [-1, 1]) {
      wp.set(s * wRad, 0.28 + yOff, wz);
      wq.setFromEuler(new THREE.Euler(0, 0, s * tilt));
      wm.compose(wp, wq, ws);
      bezels.setMatrixAt(wIdx, wm);
      panes.setMatrixAt(wIdx, wm);
      wIdx++;
    }
  }
  bezels.instanceMatrix.needsUpdate = true;
  panes.instanceMatrix.needsUpdate = true;
  boeing.add(bezels, panes);

  const pylonGeo = new THREE.BoxGeometry(0.32, 0.92, 2.95);
  const canoeGeo = createLoftedGeometry([
    { z: -1.15, hw: 0.05, top: 0.05, bot: 0.05 },
    { z: -0.25, hw: 0.16, top: 0.16, bot: 0.16 },
    { z:  0.85, hw: 0.14, top: 0.14, bot: 0.14 },
    { z:  1.25, hw: 0.04, top: 0.04, bot: 0.04 }
  ], 10, { closeStart: true, closeEnd: true });

  const nacProfile = [
    new THREE.Vector2(0.76,  1.25),
    new THREE.Vector2(0.84,  1.62),
    new THREE.Vector2(0.95,  1.68),
    new THREE.Vector2(1.02,  1.45),
    new THREE.Vector2(1.04,  0.40),
    new THREE.Vector2(0.98, -0.85),
    new THREE.Vector2(0.78, -1.68),
    new THREE.Vector2(0.74, -1.68),
    new THREE.Vector2(0.76,  1.25)
  ];
  const nacGeo = new THREE.LatheGeometry(nacProfile, 26);
  nacGeo.rotateX(Math.PI / 2);
  const lipGeo = new THREE.TorusGeometry(0.895, 0.072, 12, 28);
  const bladeGeo = new THREE.BoxGeometry(0.18, 0.72, 0.032);
  const coreGeo = new THREE.CylinderGeometry(0.46, 0.56, 1.15, 18);
  coreGeo.rotateX(Math.PI / 2);
  const plugGeo = new THREE.ConeGeometry(0.32, 0.92, 16);
  plugGeo.rotateX(-Math.PI / 2);
  const chevGeo = new THREE.ConeGeometry(0.16, 0.34, 3);
  chevGeo.rotateX(-Math.PI / 2);

  for (const s of [-1, 1]) {
    const mainWingGeo = createAirfoilPanel([
      { le: [s * 1.28, -0.58, 4.18], te: [s * 1.28, -0.58, -3.55], up: [0, 1, 0], thick: 0.135, camber: 0.025 },
      { le: [s * 5.20, -0.22, 1.55], te: [s * 5.20, -0.22, -3.95], up: [0, 1, 0], thick: 0.115, camber: 0.022 },
      { le: [s * 13.75, 0.56, -3.65], te: [s * 13.75, 0.56, -5.45], up: [0, 1, 0], thick: 0.095, camber: 0.015 }
    ], 14);
    const wing = new THREE.Mesh(mainWingGeo, wingMat);
    boeing.add(wing);
    (boeing.userData.wingParts ??= {})[s] = [wing];

    const upperWinglet = createAirfoilPanel([
      { le: [s * 13.72, 0.56, -3.66], te: [s * 13.72, 0.56, -5.42], up: [-s, 0.3, 0], thick: 0.082 },
      { le: [s * 14.12, 1.32, -4.18], te: [s * 14.12, 1.32, -5.52], up: [-s, 0.18, 0], thick: 0.072 },
      { le: [s * 14.62, 2.86, -5.18], te: [s * 14.62, 2.86, -5.78], up: [-s, 0.12, 0], thick: 0.060 }
    ], 8);
    const upperWingletMesh = new THREE.Mesh(upperWinglet, liveryBlue);
    boeing.add(upperWingletMesh);
    boeing.userData.wingParts[s].push(upperWingletMesh);
    const lowerFinlet = createAirfoilPanel([
      { le: [s * 13.74, 0.50, -3.95], te: [s * 13.74, 0.50, -5.32], up: [-s, -0.4, 0], thick: 0.070 },
      { le: [s * 14.24, -0.45, -4.78], te: [s * 14.24, -0.45, -5.38], up: [-s, -0.4, 0], thick: 0.055 }
    ], 6);
    const lowerFinletMesh = new THREE.Mesh(lowerFinlet, liveryBlue);
    boeing.add(lowerFinletMesh);
    boeing.userData.wingParts[s].push(lowerFinletMesh);

    for (const [fx, fy, fz, sc] of [[3.25, -0.78, -2.55, 1.0], [5.85, -0.52, -2.92, 0.92], [8.55, -0.24, -3.38, 0.80], [11.05, 0.04, -3.82, 0.68]]) {
      const cn = new THREE.Mesh(canoeGeo, whiteGloss);
      cn.position.set(s * fx, fy, fz);
      cn.scale.setScalar(sc);
      boeing.add(cn);
      boeing.userData.wingParts[s].push(cn);
    }

    const hStabGeo = createAirfoilPanel([
      { le: [s * 0.45, 0.58, -11.45], te: [s * 0.45, 0.58, -15.35], up: [0, 1, 0], thick: 0.088 },
      { le: [s * 5.65, 1.18, -14.45], te: [s * 5.65, 1.18, -15.88], up: [0, 1, 0], thick: 0.070 }
    ], 10);
    boeing.add(new THREE.Mesh(hStabGeo, wingMat));

    const ex = s * 5.35, ey = -1.32, ez = 1.35;
    const pylon = new THREE.Mesh(pylonGeo, silverMat);
    pylon.position.set(ex, -0.62, ez - 0.15);
    boeing.add(pylon);
    boeing.userData.wingParts[s].push(pylon);

    const nacGroup = new THREE.Group();
    nacGroup.position.set(ex, ey, ez);
    nacGroup.add(new THREE.Mesh(nacGeo, whiteGloss));

    const intakeLip = new THREE.Mesh(lipGeo, chromeMat);
    intakeLip.position.z = 1.65;
    nacGroup.add(intakeLip);

    const innerDuct = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.80, 1.4, 20, 1, true), ductDarkMat);
    innerDuct.rotation.x = Math.PI / 2;
    innerDuct.position.z = 0.92;
    nacGroup.add(innerDuct);

    const fanBack = new THREE.Mesh(new THREE.CircleGeometry(0.82, 18), ductDarkMat);
    fanBack.position.z = 0.65;
    nacGroup.add(fanBack);

    const fanRotor = new THREE.Group();
    fanRotor.position.z = 1.18;
    const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.56, 16), darkMetal);
    spinner.rotation.x = Math.PI / 2;
    spinner.position.z = 0.24;
    fanRotor.add(spinner);
    const swirl = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.28, 0.22), whiteGloss);
    swirl.position.set(0.05, 0.10, 0.24);
    swirl.rotation.set(0.65, 0, 0.52);
    fanRotor.add(swirl);
    for (let b = 0; b < 18; b++) {
      const ang = (b / 18) * Math.PI * 2;
      const pivot = new THREE.Group();
      pivot.rotation.z = ang;
      const blade = new THREE.Mesh(bladeGeo, darkMetal);
      blade.position.set(0, 0.48, 0);
      blade.rotation.y = 0.46;
      pivot.add(blade);
      fanRotor.add(pivot);
    }
    nacGroup.add(fanRotor);
    fanGroups.push(fanRotor);

    for (let c = 0; c < 12; c++) {
      const ang = (c / 12) * Math.PI * 2;
      const cv = new THREE.Group();
      cv.rotation.z = ang;
      const tooth = new THREE.Mesh(chevGeo, whiteGloss);
      tooth.position.set(0, 0.76, -1.78);
      cv.add(tooth);
      nacGroup.add(cv);
    }
    const core = new THREE.Mesh(coreGeo, silverMat);
    core.position.z = -1.90;
    nacGroup.add(core);
    const plug = new THREE.Mesh(plugGeo, darkMetal);
    plug.position.z = -2.42;
    nacGroup.add(plug);
    boeing.add(nacGroup);
    boeing.userData.wingParts[s].push(nacGroup);

    attachFlameBlades(boeing, ex, ey, ez - 2.38, 0.36, s > 0 ? 2 : 0, bladesList);

    const nav = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), basic(s > 0 ? 0xff2222 : 0x22c55e));
    nav.position.set(s * 13.86, 0.56, -4.12);
    boeing.add(nav);
    boeing.userData.wingParts[s].push(nav);
    const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 6), basic(0xffffff));
    strobe.position.set(s * 14.66, 2.86, -5.45);
    boeing.add(strobe);
    boeing.userData.wingParts[s].push(strobe);
    beaconMeshes.push(strobe);
  }

  const tailWhite = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), basic(0xffffff));
  tailWhite.position.set(0, 0.62, -16.45);
  boeing.add(tailWhite);

  const vFinGeo = createAirfoilPanel([
    { le: [0, 1.38, -7.85], te: [0, 1.38, -14.85], up: [1, 0, 0], thick: 0.088 },
    { le: [0, 2.35, -10.05], te: [0, 2.35, -15.10], up: [1, 0, 0], thick: 0.082 },
    { le: [0, 7.05, -13.95], te: [0, 7.05, -16.20], up: [1, 0, 0], thick: 0.068 }
  ], 12);
  boeing.add(new THREE.Mesh(vFinGeo, tailMat));

  const gear = new THREE.Group();
  boeing.add(gear);
  boeing.userData.gear = gear;

  const nOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.10, 1.12, 10), silverMat);
  nOuter.position.set(0, -1.25, 10.6);
  gear.add(nOuter);
  const nPiston = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.72, 10), chromeMat);
  nPiston.position.set(0, -1.85, 10.6);
  gear.add(nPiston);
  const nDrag = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.15, 6), darkMetal);
  nDrag.position.set(0, -1.28, 10.15); nDrag.rotation.x = 0.65;
  gear.add(nDrag);
  for (const wx of [-0.26, 0.26]) {
    const nw = createWheelAssembly(0.42, 0.22, tireMat, silverMat, darkMetal);
    nw.position.set(wx, -BOEING_GEAR + 0.42, 10.6);
    gear.add(nw);
  }
  const nLight = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 0.08), basic(0xfffde6));
  nLight.position.set(0, -1.32, 10.74);
  gear.add(nLight);
  for (const s of [-1, 1]) {
    const nDoor = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.78, 1.72), whiteGloss);
    nDoor.position.set(s * 0.46, -1.22, 10.55);
    gear.add(nDoor);
  }

  for (const s of [-1, 1]) {
    const mx = s * 2.95, mz = -1.1;
    const mOuter = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.15, 1.10, 10), silverMat);
    mOuter.position.set(mx, -1.12, mz);
    gear.add(mOuter);
    const mPiston = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.125, 0.85, 10), chromeMat);
    mPiston.position.set(mx, -1.68, mz);
    gear.add(mPiston);
    const sideBrace = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 1.65, 6), silverMat);
    sideBrace.position.set(mx - s * 0.56, -1.06, mz);
    sideBrace.rotation.z = s * 0.88;
    gear.add(sideBrace);
    const bogieBeam = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 1.56), silverMat);
    bogieBeam.position.set(mx, -BOEING_GEAR + 0.54, mz);
    gear.add(bogieBeam);
    for (const wz of [-0.62, 0.62]) {
      for (const wx of [-0.36, 0.36]) {
        const mw = createWheelAssembly(0.54, 0.28, tireMat, silverMat, darkMetal);
        mw.position.set(mx + wx, -BOEING_GEAR + 0.54, mz + wz);
        gear.add(mw);
      }
    }
    const mDoor = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.92, 1.98), whiteGloss);
    mDoor.position.set(mx + s * 0.54, -1.14, mz);
    gear.add(mDoor);
  }

  boeing.userData.bomb = null;
  boeing.userData.muzzle = [];
  boeing.userData.fans = fanGroups;
  boeing.userData.flameBlades = bladesList;
  scene.add(boeing);
}

function updateAircraftFlame(ac, throttle, afterburner, active, elapsed) {
  if (goldWarpEffects.length > 0 || goldWarpFovTimer > 0) updateGoldWarpEffects(elapsed);
  const exhausts = ac?.mesh?.userData?.exhausts;
  if (exhausts) {
    for (const plume of exhausts) {
      const pulsing = ac.id === 'jet' && isInSpace();
      atomicPulse(plume, active && pulsing, throttle, afterburner, elapsed);
      plume.visible = active && !pulsing;
      const uniforms = plume.material.uniforms;
      uniforms.clockTime.value = elapsed;
      uniforms.power.value = 0.16 + 0.7 * clamp(throttle || 0, 0, 1) + (afterburner ? 0.55 : 0);
      uniforms.blue.value = goldJetActive ? 1 : 0;
    }
    return;
  }
  const blades = ac?.mesh?.userData?.flameBlades;
  if (!blades || !blades.length) return;
  const t = clamp(throttle || 0, 0, 1);

  if (!active && t <= 0.001) {
    for (let i = 0; i < blades.length; i++) {
      const blade = blades[i];
      const width = blade.baseWidth * 0.65;
      const height = Math.max(0.05, blade.baseWidth * flameAspect * 0.04 * blade.lengthMult);
      blade.mesh.scale.set(width * blade.flip, height, 1);
      blade.mat.opacity = 0.2;
    }
    return;
  }

  const shouldSwap = elapsed < lastFlameSwap || elapsed - lastFlameSwap >= 0.04;
  if (shouldSwap) {
    lastFlameSwap = elapsed;
    for (const fleetAc of aircraftFleet) {
      const useBlue = fleetAc.id === 'jet' && goldJetActive && flameTexturesBlue.length > 0;
      const texSet = useBlue ? flameTexturesBlue : flameTextures;
      const count = texSet.length;
      const acBlades = fleetAc.mesh?.userData?.flameBlades || [];
      for (let i = 0; i < acBlades.length; i++) {
        const blade = acBlades[i];
        if (count > 1) {
          let nextIdx = Math.floor(Math.random() * count);
          if (nextIdx === blade.texIdx) nextIdx = (nextIdx + 1) % count;
          blade.texIdx = nextIdx;
          blade.mat.map = texSet[nextIdx];
        } else if (count === 1) {
          blade.texIdx = 0;
          blade.mat.map = texSet[0];
        }
        blade.flip = Math.random() < 0.5 ? -1 : 1;
        blade.baseOpacity = blade.minOp + Math.random() * (blade.maxOp - blade.minOp);
      }
    }
  }

  const stretch = active
    ? (0.22 + t * 0.78 + (afterburner ? 0.34 : 0))
    : 0.04;

  const throttleAlpha = active ? (0.45 + t * 0.55) : 0.2;

  for (let i = 0; i < blades.length; i++) {
    const blade = blades[i];
    const wJitter = active ? (0.94 + Math.random() * 0.12) : 0.65;
    const hJitter = active ? (0.93 + Math.random() * 0.14) : 1.0;
    const width = blade.baseWidth * wJitter;
    const naturalHeight = blade.baseWidth * flameAspect;
    const height = Math.max(0.05, naturalHeight * stretch * blade.lengthMult * hJitter);

    blade.mesh.scale.set(width * blade.flip, height, 1);
    blade.mat.opacity = clamp(
      blade.baseOpacity * throttleAlpha * (0.86 + Math.random() * 0.26),
      0.08,
      1.0
    );
  }
}

function findClearLaxRunwaySpot() {
  const candidates = [465, 500, 540, 580, 620, 650].map(z => [LAX_AIRPORT.x, z + LOS_AURA_DZ]);
  const halfExtent = 14;
  for (const [cx, cz] of candidates) {
    let blocked = false;
    for (const b of worldBoxes) {
      if ((b.type && b.type !== 'solid') || b.solid === false) continue;
      if (b.maxY - b.minY < 1.5) continue;
      if (cx + halfExtent >= b.minX && cx - halfExtent <= b.maxX && cz + halfExtent >= b.minZ && cz - halfExtent <= b.maxZ) {
        blocked = true;
        break;
      }
    }
    if (!blocked) return { x: cx, z: cz };
  }
  return { x: LAX_AIRPORT.x, z: LAX_AIRPORT.z };
}

function createAircraftRecord(specs, mesh, spawn) {
  const gy = groundHeight(spawn.x, spawn.z);
  return {
    id: specs.id,
    specs,
    mesh,
    spawn: { ...spawn },
    spawnVerified: specs.id === 'jet',
    pos: new THREE.Vector3(spawn.x, gy + specs.gearHeight, spawn.z),
    q: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, spawn.yaw, 0)),
    ground: true,
    hull: 100,
    nukes: specs.hasWeapons ? 4 : 0,
    dead: 0,
    missingWings: new Set()
  };
}

function saveActiveToRecord() {
  if (!activeAircraft) return;
  activeAircraft.pos.copy(jetState.pos);
  activeAircraft.q.copy(jetState.q);
  activeAircraft.ground = jetState.ground;
  activeAircraft.hull = jetState.hull;
  activeAircraft.nukes = jetState.nukes;
  activeAircraft.dead = jetState.dead;
}

function loadRecordToJetState(ac) {
  activeAircraft = ac;
  jetState.type = ac.id;
  jetState.specs = ac.specs;
  if (ac.id === 'jet') syncJetSpeedCaps();
  jetState.pos.copy(ac.pos);
  jetState.q.copy(ac.q);
  jetState.ground = ac.ground;
  jetState.hull = ac.hull;
  jetState.nukes = ac.nukes;
  jetState.dead = ac.dead;
  jetState.speed = 0;
  jetState.sonicKick = 0;
  jetState.throttle = 0;
  jetState.afterburner = false;
  jetState.sink = 0;
  jetState.gp = 0;
  jetState.pitchRate = 0;
  jetState.rollRate = 0;
  jetState.yawRate = 0;
  jetState.sx = 0;
  jetState.sy = 0;
  jetState.agl = Math.max(0, jetState.pos.y - ac.specs.gearHeight - groundHeight(jetState.pos.x, jetState.pos.z));
  jetState.verticalSpeed = 0;
  jetState.nukeCooldown = 0;
  jetState.muzzle = 0;
}

function resetAircraft(ac) {
  if (!ac) return;
  if (ac.id === 'boeing') {
    const spot = findClearLaxRunwaySpot();
    ac.spawn.x = spot.x;
    ac.spawn.z = spot.z;
    ac.spawnVerified = worldBoxes.length > 0;
  }
  const gy = ac.id === 'jet' ? AIRFIELD.y : groundHeight(ac.spawn.x, ac.spawn.z);
  ac.pos.set(ac.spawn.x, gy + ac.specs.gearHeight, ac.spawn.z);
  ac.q.setFromEuler(new THREE.Euler(0, ac.spawn.yaw, 0));
  ac.ground = true;
  ac.hull = 100;
  ac.nukes = ac.specs.hasWeapons ? 4 : 0;
  ac.dead = 0;
  ac.missingWings.clear();
  ac.bailout = null;
  ac.remoteVelocity = null;
  ac.mesh.visible = true;

  if (activeAircraft === ac) {
    loadRecordToJetState(ac);
    jetState.crashCamTimer = 0;
  }
  if (ac.id === 'jet') {
    clearParachute();
    setJetGold(false, false);
    missileCooldown = 0;
  }
}

function placePlayerAt(x, z, fx, fz) {
  let placed = false;
  for (const [ox, oz] of [[0,0],[2,0],[-2,0],[0,2],[0,-2],[4,4],[-4,-4],[6,0],[0,6],[-6,0],[0,-6]]) {
    const px = x + ox, pz = z + oz, g = groundHeight(px, pz), y = computeSupportFloor(px, pz, g + 0.5, 0.42);
    if (!collidesHorizontally(px, pz, y, 1.75, 0.42)) {
      player.x = px; player.y = y; player.z = pz;
      placed = true;
      break;
    }
  }
  if (!placed) {
    const g = groundHeight(x, z);
    player.x = x;
    player.y = computeSupportFloor(x, z, g + 0.5, 0.42);
    player.z = z;
  }
  player.vy = 0; player.pvx = 0; player.pvz = 0; player.grounded = true; player.peakAirY = player.y; player.pitch = 0;
  player.yaw = Math.atan2(-fx, -fz);
}

function hangarSpawn() { placePlayerAt(AIRFIELD.spawnX-11, AIRFIELD.rz, 1, 0); }

function clearParachute() {
  chuteActive = false;
  ejectFreefall = null;
  if (chute) chute.visible = false;
}

// The strike jet has a dedicated passenger and interpolation protocol.
function fleetRow(ac) {
  const flying = jetState.flying && ac === activeAircraft;
  const state = flying ? jetState : ac;
  return [ac.id,...state.pos.toArray(),...state.q.toArray(),+!!state.ground,state.dead || 0,+flying];
}
hooks.pilotedPlane = () => jetState.flying && activeAircraft && activeAircraft.id !== 'jet'
  ? fleetRow(activeAircraft) : null;
hooks.fleetRows = () => aircraftFleet.slice(1).map(ac => {
  const row = fleetRow(ac);
  if (ac.remoteUntil > performance.now()) row[10] = 1;
  return row;
});
hooks.syncPlane = row => {
  if (!Array.isArray(row) || row.length !== 11 || !row.slice(1).every(Number.isFinite)) return;
  const ac = aircraftFleet.find(a => a.id === row[0]);
  if (!ac || ac.id === 'jet' || (jetState.flying && activeAircraft === ac)) return;
  ac.pos.fromArray(row,1);
  ac.q.fromArray(row,4).normalize();
  ac.ground = !!row[8];
  ac.dead = row[9];
  ac.remoteUntil = row[10] ? performance.now()+500 : 0;
  if (row[10]) ac.bailout = null;
};

function findNearestBoardableAircraft() {
  if (hooks.inArena?.()) return null;
  if (jetState.flying || jetPassenger || gameState.inCar || meteorDrop.active) return null;
  let best = null;
  let bestDist = Infinity;
  for (const ac of aircraftFleet) {
    if (ac.dead > 0 || ac.bailout || (hooks.mpActive() && ac.remoteUntil > performance.now())) continue;
    const dist = Math.hypot(player.x - ac.pos.x, player.z - ac.pos.z);
    if (dist < ac.specs.boardRadius && Math.abs(player.y - (ac.pos.y - ac.specs.gearHeight)) < 4.5 && dist < bestDist) {
      best = ac;
      bestDist = dist;
    }
  }
  return best;
}

function nearJet() {
  return !!findNearestBoardableAircraft();
}

export function isJetFlying() { return jetState.flying; }
export function isNearJet() { return nearJet(); }
export function getJetState() { return jetState; }
export function warpToAirBunker() {
  if (hooks.inArena?.()) return false;
  if (gameState.inCar || meteorDrop.active || jetState.flying) return false;
  clearParachute();
  hangarSpawn(); pushFeed('WARPED TO THE REDROCK AIR BASE — FACE THE HANGAR AND GO IN', 'border-l-sky-400'); return true;
}

function stopEngineAudio() {
  const a = jetState.au;
  if (!a) return;
  jetState.au = null;
  sfx.mix.remove(a.emitter);
  try { a.o1.stop(); } catch (_) {}
  try { a.o2.stop(); } catch (_) {}
  try { a.source.stop(); } catch (_) {}
  try { a.o1.disconnect(); } catch (_) {}
  try { a.o2.disconnect(); } catch (_) {}
  try { a.filter.disconnect(); } catch (_) {}
  try { a.gain.disconnect(); } catch (_) {}
  try { a.source.disconnect(); } catch (_) {}
  try { a.noiseFilter.disconnect(); } catch (_) {}
  try { a.noiseGain.disconnect(); } catch (_) {}
}

function startEngineAudio() {
  if (!sfx.ctx || sfx.ctx.state === 'closed') return;
  if (jetState.au && jetState.au.ctx !== sfx.ctx) stopEngineAudio();
  if (jetState.au) return;
  const c = sfx.ctx;
  const o1 = c.createOscillator(), o2 = c.createOscillator(), filter = c.createBiquadFilter(), gain = c.createGain();
  const noise = c.createBuffer(1, c.sampleRate, c.sampleRate), data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const source = c.createBufferSource(); source.buffer = noise; source.loop = true;
  const noiseFilter = c.createBiquadFilter(), noiseGain = c.createGain();
  o1.type = 'sawtooth'; o2.type = 'square'; filter.type = 'lowpass'; noiseFilter.type = 'bandpass';
  gain.gain.value = noiseGain.gain.value = 0.0001;
  const emitter = sfx.mix.emitter(jetState.pos.clone(), 9, 0.48);
  o1.connect(filter); o2.connect(filter); filter.connect(gain); gain.connect(emitter.input);
  source.connect(noiseFilter); noiseFilter.connect(noiseGain); noiseGain.connect(emitter.input);
  o1.start(); o2.start(); source.start();
  jetState.au = { emitter, o1, o2, filter, gain, source, noiseFilter, noiseGain, ctx: c };
}

function engineAudio(on) {
  if (!on || !sfx.enabled) {
    stopEngineAudio();
    return;
  }
  if (!jetState.au) startEngineAudio();
  const a = jetState.au;
  if (!a) return;
  a.emitter.position.set(0, 0, jetState.type === 'boeing' ? -6 : -2.7)
    .applyQuaternion(jetState.q).add(jetState.pos);
  const t = a.ctx.currentTime;
  const isBoeing = jetState.type === 'boeing';
  const heli=jetState.type==='kestrel';
  const basePitch = isBoeing ? 30 : heli ? 14 : 40;
  const fr = basePitch + jetState.throttle * (isBoeing ? 44 : 60) + (jetState.afterburner ? 16 : 0);
  a.o1.frequency.setTargetAtTime(fr, t, 0.08); a.o2.frequency.setTargetAtTime(fr * 0.5, t, 0.08);
  a.filter.frequency.setTargetAtTime(200 + jetState.throttle * (isBoeing ? 520 : 700), t, 0.1);
  const beat=heli ? 1+.5*Math.sin(t*102) : 1;
  a.gain.gain.setTargetAtTime((0.03 + jetState.throttle * 0.05)*beat, t, heli?.012:.1);
  a.noiseFilter.frequency.setTargetAtTime(520 + jetState.speed * 5, t, 0.1);
  a.noiseGain.gain.setTargetAtTime(0.01 + jetState.throttle * 0.05 + jetState.speed * 0.0002 + (jetState.afterburner ? 0.04 : 0), t, 0.1);
}

export function boardJet() {
  if (hooks.inArena?.()) return false;
  const targetAc = findNearestBoardableAircraft();
  if (!targetAc) return false;
  if (targetAc.id === 'jet' && hooks.mpJetLocked()) {
    const flight = hooks.mpJetRemoteState();
    if (!flight?.flying || flight.dead) {
      pushFeed('STRIKE JET IS IN USE BY ANOTHER PLAYER', 'border-l-rose-500');
      return false;
    }
    jetPassenger = true;
    passengerFlight = flight;
    gameState.inCar = true;
    gameState.activeCarIndex = -2;
    clearParachute();
    pushFeed('BOARDED AS A PASSENGER — PRESS [F] TO EXIT / EJECT', 'border-l-sky-400');
    return true;
  }
  clearParachute();
  loadRecordToJetState(targetAc);
  jetState.flying = true; inputState.isPrimaryFireHeld = false; gameState.isAiming = false; player.crouching = false;
  jetState.sx = jetState.sy = 0; jetState.cameraMode = 0; jetState.cameraQ.copy(jetState.q);
  netSyncTimer = 0;

  const atBunker = jetState.pos.x > AIRFIELD.hangerX0 && jetState.pos.x < AIRFIELD.hangerX1 && Math.abs(jetState.pos.z - AIRFIELD.rz) < 22;
  const atLax = jetState.pos.x >= LAX_AIRPORT.minX && jetState.pos.x <= LAX_AIRPORT.maxX && jetState.pos.z >= LAX_AIRPORT.minZ && jetState.pos.z <= LAX_AIRPORT.maxZ;
  if ((atBunker || atLax) && ((targetAc.specs.hasWeapons && jetState.nukes < 4) || jetState.hull < 100)) {
    jetState.nukes = targetAc.specs.hasWeapons ? 4 : 0;
    jetState.hull = 100;
    saveActiveToRecord();
    pushFeed(targetAc.specs.hasWeapons ? 'JET REARMED, REPAIRED & REFUELED' : 'AIRLINER REPAIRED & REFUELED', 'border-l-emerald-400');
  }

  sfx.unlock(); startEngineAudio();
  const hud = hudEls.root || document.getElementById('jet-hud'); if (hud) hud.style.display = 'block';
  if (onMoon()) pushFeed('SELENE 01  /  LAUNCH SEQUENCE', 'border-l-sky-400');
  else pushFeed(targetAc.id==='kestrel' ? 'KESTREL   •   SPACE / C LIFT & DESCEND   •   W/S FLY   •   A/D TURN   •   F EXIT'
    : `${targetAc.specs.name} READY — W/S THROTTLE, MOUSE DOWN = PITCH UP, A/D ROLL`, 'border-l-sky-400');
  if (targetAc.id === 'jet') hooks.mpWorldEvent({ t: 'jet_board' });
  return true;
}

export function isAircraftFlying() { return jetState.flying || jetPassenger; }

function getPassengerJetState() {
  if (!jetPassenger) return null;
  const flight = hooks.mpJetRemoteState();
  return flight?.flying && !flight.dead ? { ...flight, passenger: true, seat: 1 } : null;
}

function followPassengerJet(flight) {
  passengerFlight = flight;
  player.x = flight.x;
  player.y = flight.y;
  player.z = flight.z;
  player.vy = 0;
  player.pvx = 0;
  player.pvz = 0;
  player.grounded = true;
  player.peakAirY = player.y;
  const q = _q0.set(flight.qx || 0, flight.qy || 0, flight.qz || 0, flight.qw || 1);
  _vPassengerPos.set(flight.x, flight.y, flight.z);
  _vCamPos.set(0, 1.35, -1.5).applyQuaternion(q).add(_vPassengerPos);
  _vForward.set(0, 0, 1).applyQuaternion(q);
  camera.up.set(0, 1, 0);
  camera.position.copy(_vCamPos);
  camera.lookAt(flight.x + _vForward.x * 26, flight.y + 1.2 + _vForward.y * 26, flight.z + _vForward.z * 26);
  camera.fov = 72;
  camera.near = 0.14;
  camera.far = 760;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  fpRoot.visible = false;
}

export function endJetFlight() {
  saveActiveToRecord();
  guided = null;
  jetState.flying = false;
  stopEngineAudio();
  clearJetKeys();
  gunTimerInternal = 0;
  const hud = hudEls.root || document.getElementById('jet-hud'); if (hud) hud.style.display = 'none';
  camera.up.set(0, 1, 0); camera.rotation.z = 0; camera.fov = 72; camera.near = 0.14; camera.far = 760; camera.updateProjectionMatrix();
  for (const ac of aircraftFleet) {
    if (ac.mesh?.userData?.can) ac.mesh.userData.can.visible = true;
    if (ac.mesh?.userData?.cockpitInterior) ac.mesh.userData.cockpitInterior.visible = false;
  }
}

function buildParachute() {
  const group = new THREE.Group();
  const canopyMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.75, side: THREE.DoubleSide, emissive: 0x0a1d4d, emissiveIntensity: 0.18 });
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(3.2, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.48), canopyMat);
  canopy.scale.y = 0.48;
  canopy.position.y = 4.2;
  group.add(canopy);

  const ropeMat = new THREE.LineBasicMaterial({ color: 0xf1f5f9, transparent: true, opacity: 0.78 });
  const ropePts = [];
  for (const sx of [-2.2, 2.2]) {
    for (const sz of [-2.2, 2.2]) {
      ropePts.push(new THREE.Vector3(sx, 3.7, sz), new THREE.Vector3(sx * 0.18, 0.15, sz * 0.18));
    }
  }
  group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(ropePts), ropeMat));
  scene.add(group);
  return group;
}

function beginEjection(x, y, z, vx = 0, vz = 0) {
  clearParachute();
  player.x = x;
  player.y = y;
  player.z = z;
  player.vy = 5;
  player.pvx = vx * 0.28;
  player.pvz = vz * 0.28;
  player.grounded = false;
  player.peakAirY = y;
  ejectFreefall = { time: 0 };
  pushFeed('EJECTED \u2014 AUTOMATIC PARACHUTE ARMED', 'border-l-sky-400');
}

function updateEjection(dt) {
  if (!ejectFreefall) return;
  ejectFreefall.time += dt;
  const floor = Math.max(
    groundHeight(player.x, player.z, player.y),
    computeSupportFloor(player.x, player.z, player.y + 0.6, 0.42)
  );
  // Allow a short free fall when altitude permits, and deploy early enough
  // to slow down before the next physics step reaches the surface.
  const deployHeight = Math.max(12, Math.max(0, -player.vy) * 0.7 + 8);
  if (player.y - floor <= deployHeight) {
    ejectFreefall = null;
    chute = chute || buildParachute();
    chute.visible = true;
    chuteActive = true;
    player.vy = Math.max(player.vy, -4);
    player.peakAirY = player.y;
    pushFeed('PARACHUTE DEPLOYED', 'border-l-sky-400');
  }
}

function updateAbandonedAircraft(dt) {
  for (const ac of aircraftFleet) {
    const fall = ac.bailout;
    if (!fall) continue;
    fall.velocity.y -= 14 * dt;
    fall.velocity.multiplyScalar(Math.exp(-0.045 * dt));
    ac.pos.addScaledVector(fall.velocity, dt);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(ac.q);
    const direction = fall.velocity.clone().normalize();
    if (direction.lengthSq() > 0) {
      const turn = new THREE.Quaternion().setFromUnitVectors(forward, direction);
      const target = turn.multiply(ac.q);
      ac.q.slerp(target, 1 - Math.exp(-dt * 1.6));
    }
    const floor = groundHeight(ac.pos.x, ac.pos.z, ac.pos.y);
    const hitBox = worldBoxes.some(b =>
      (!b.type || b.type === 'solid') && b.solid !== false &&
      ac.pos.x + 2 > b.minX && ac.pos.x - 2 < b.maxX &&
      ac.pos.z + 2 > b.minZ && ac.pos.z - 2 < b.maxZ &&
      ac.pos.y - 1 > b.minY && ac.pos.y - 1 < b.maxY
    );
    if (ac.pos.y <= floor + ac.specs.gearHeight || hitBox) {
      ac.pos.y = Math.max(ac.pos.y, floor + 0.5);
      const explosive = ac.id === 'jet' || (fall.velocity.length() > 55 && direction.y < -0.65);
      if (explosive) crashExplosion(ac.pos);
      if (ac.id === 'jet' && !fall.remote) hooks.mpWorldEvent({ t: 'jet_crash', x: ac.pos.x, y: ac.pos.y, z: ac.pos.z, explosive });
      ac.bailout = null;
      ac.mesh.visible = false;
      ac.dead = 6;
    }
  }
}

registerJet({
  get state() { return jetState; },
  park() {
    jetState.ground = true; jetState.speed = jetState.throttle = 0; jetState.afterburner = false;
    endJetFlight();
  }
});

export function leaveJet() {
  if (moonBusy()) return;
  if (jetPassenger) {
    const flight = hooks.mpJetRemoteState() || passengerFlight;
    jetPassenger = false;
    gameState.inCar = false;
    gameState.activeCarIndex = -1;
    if (flight && flight.ground && (flight.speed || 0) < 12) {
      _vLeft.set(1, 0, 0).applyQuaternion(_q0.set(flight.qx || 0, flight.qy || 0, flight.qz || 0, flight.qw || 1));
      placePlayerAt(flight.x + _vLeft.x * 7, flight.z + _vLeft.z * 7, -_vLeft.x, -_vLeft.z);
      pushFeed('EXITED THE STRIKE JET', 'border-l-sky-400');
    } else if (flight) {
      beginEjection(flight.x, flight.y, flight.z);
    }
    passengerFlight = null;
    camera.up.set(0, 1, 0);
    camera.fov = 72;
    camera.near = 0.14;
    camera.far = 760;
    camera.updateProjectionMatrix();
    return;
  }
  const ac = activeAircraft || aircraftFleet[0];
  const exitOffset = ac.id === 'boeing' ? 9.5 : ac.id==='kestrel'?3.2:7;
  if (jetState.ground && jetState.speed < 12) {
    endJetFlight(); jetState.speed = 0; jetState.throttle = 0;
    _vLeft.copy(X_LEFT).applyQuaternion(jetState.q);
    placePlayerAt(jetState.pos.x + _vLeft.x * exitOffset, jetState.pos.z + _vLeft.z * exitOffset, -_vLeft.x, -_vLeft.z);
    pushFeed(`EXITED THE ${ac.specs.name}`, 'border-l-sky-400');
    if (ac.id === 'jet') hooks.mpWorldEvent({ t: 'jet_exit', eject: false, x: jetState.pos.x, y: jetState.pos.y, z: jetState.pos.z });
  } else {
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(jetState.q);
    const velocity = forward.multiplyScalar(jetState.speed);
    const ejectPos = jetState.pos.clone();
    endJetFlight();
    ac.bailout = { velocity };
    ac.ground = false;
    ac.mesh.visible = true;
    beginEjection(ejectPos.x, ejectPos.y + 1.5, ejectPos.z, velocity.x, velocity.z);
    if (ac.id === 'jet') hooks.mpWorldEvent({ t: 'jet_exit', eject: true, x: ejectPos.x, y: ejectPos.y, z: ejectPos.z });
  }
}

function getExplosionTex() {
  if (!explosionTex) {
    explosionTex = textureLoader.load('assets/images/explosion.png', tex => {
      const img = tex.image;
      if (img && img.width > 0 && img.height > 0) {
        explosionAspect = img.width / img.height;
      }
    });
    if ('colorSpace' in explosionTex && THREE.SRGBColorSpace) {
      explosionTex.colorSpace = THREE.SRGBColorSpace;
    }
  }
  return explosionTex;
}

function spawnExplosionSprite(position, scale, life = 1.3, tint = 0xffffff, baseOpacity = 0.98) {
  const mat = new THREE.SpriteMaterial({
    map: getExplosionTex(),
    color: tint,
    transparent: true,
    opacity: baseOpacity,
    depthWrite: false,
    fog: false
  });
  const sprite = new THREE.Sprite(mat);
  const groundY = groundHeight(position.x, position.z);
  const initSize = Math.max(2, 6 * scale);
  const aspect = explosionAspect || 1;
  sprite.position.set(position.x, Math.max(position.y, groundY + initSize * 0.36), position.z);
  sprite.scale.set(initSize * aspect, initSize, 1);
  sprite.renderOrder = 14;
  mat.rotation = (Math.random() - 0.5) * 0.45;
  scene.add(sprite);
  effects.push({
    mesh: sprite,
    isSprite: true,
    time: 0,
    life,
    scale,
    baseOpacity,
    baseY: position.y,
    groundY
  });
  return sprite;
}

function getDebrisGeo() {
  if (!sharedDebrisGeo) sharedDebrisGeo = new THREE.BoxGeometry(1, 1, 1);
  return sharedDebrisGeo;
}

function getDebrisMats() {
  if (!debrisMats) {
    debrisMats = [
      material(0x4b5563, { metalness: 0.6, roughness: 0.4 }),
      material(0x1f2937),
      material(0xd92b2b)
    ];
  }
  return debrisMats;
}

function crashExplosion(position, local = true) {
  boom(position, 2.8, 8, 1.55);
  for (let i = 0; i < 3; i++) {
    const offset = new THREE.Vector3((Math.random() - 0.5) * 9, Math.random() * 4.5, (Math.random() - 0.5) * 9);
    const p = position.clone().add(offset);
    scheduleTimeout(() => {
      spawnExplosionSprite(p, 1.95 + Math.random() * 0.65, 1.45, 0xffffff, 0.96);
      [0xf97316, 0xef4444, 0x1f2937, 0x374151].forEach(c => spawnParticles(p.x, p.y, p.z, c, 14, 20));
      sfx.playAt('crash', p, 0.47, 0.86 - i * 0.08);
    }, i * 140);
  }
  [0xf97316, 0xfacc15, 0xef4444, 0x1f2937, 0x111827].forEach(c => spawnParticles(position.x, position.y + 0.6, position.z, c, 22, 24));
  if (fxFlashLight) {
    if (!fxFlashLight.userData) fxFlashLight.userData = {};
    if (fxFlashLight.userData.origColor !== undefined) fxFlashLight.color.setHex(fxFlashLight.userData.origColor);
    fxFlashLight.position.set(position.x, position.y + 3, position.z);
    fxFlashLight.intensity = fxFlashLight.userData.baseIntensity || 1600;
    const flashToken = (fxFlashLight.userData.flashToken = (fxFlashLight.userData.flashToken || 0) + 1);
    scheduleTimeout(() => {
      if (fxFlashLight && fxFlashLight.userData && fxFlashLight.userData.flashToken === flashToken) {
        fxFlashLight.intensity = 0;
      }
    }, 420);
  }

  const chunkGeo = getDebrisGeo();
  const chunkMats = getDebrisMats();
  for (let i = 0; i < 12; i++) {
    const chunk = new THREE.Mesh(chunkGeo, chunkMats[i % chunkMats.length]);
    chunk.scale.set(0.5 + Math.random() * 1.1, 0.25 + Math.random() * 0.4, 0.6 + Math.random() * 1.3);
    chunk.position.set(position.x + (Math.random() - 0.5) * 3, position.y + 1 + Math.random() * 2, position.z + (Math.random() - 0.5) * 3);
    const ang = Math.random() * Math.PI * 2;
    const spd = 10 + Math.random() * 22;
    const vel = new THREE.Vector3(Math.cos(ang) * spd, 10 + Math.random() * 18, Math.sin(ang) * spd);
    const rotVel = new THREE.Vector3((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10);
    scene.add(chunk);
    debris.push({ mesh: chunk, vel, rotVel, life: 2.6 + Math.random() * 0.8, smokeTimer: 0 });
  }
  if (local) flashEdge('rgba(239,68,68,.65)');
}

function crash(message, airlinerImpact = false) {
  if (!jetState.flying) return;
  const ac = activeAircraft || aircraftFleet[0];
  const crashSite = jetState.pos.clone();
  if (ac.id !== 'boeing' || airlinerImpact) crashExplosion(crashSite);
  endJetFlight();
  ac.mesh.visible = false;
  ac.dead = 6;
  jetState.dead = 6;
  jetState.crashPos.copy(crashSite);
  jetState.crashCamTimer = 2.2;
  if (ac.id === 'boeing') {
    pushFeed(`${message} — AIRLINER CRASHED! NEW AIRLINER WILL ARRIVE AT LAX.`, 'border-l-rose-500');
  } else if(ac.id==='kestrel') {
    pushFeed(message+' — KESTREL RETURNING TO REDROCK','border-l-rose-500');
  } else {
    pushFeed(`${message} — JET CRASHED! NEW JET WILL BE READY AT THE BUNKER.`, 'border-l-rose-500');
    hooks.mpWorldEvent({ t: 'jet_crash', x: crashSite.x, y: crashSite.y, z: crashSite.z, explosive: true });
  }
  gameState.damageCooldown = 0;
  hooks.applyPlayerDamage(gameState.maxHp, message);
}

export function damageJet(amount) {
  if (!jetState.flying) return;
  jetState.hull = Math.max(0, jetState.hull - amount * 0.8);
  flashEdge('rgba(239,68,68,.48)');
  if (jetState.hull <= 0) crash(`${jetState.specs.name} DESTROYED`);
}

function rayHit(origin, direction, maxDistance, hitEntities = false) {
  let best = maxDistance;

  const ctx = getRapierCtx();
  if (ctx && typeof ctx.world.castRay === 'function') {
    try {
      const ray = new ctx.R.Ray(
        { x: origin.x, y: origin.y, z: origin.z },
        { x: direction.x, y: direction.y, z: direction.z }
      );
      const excludeCol = activeAircraft && activeAircraft._rapierCol ? activeAircraft._rapierCol : undefined;
      const rHit = ctx.world.castRay(ray, best, true, undefined, undefined, excludeCol);
      const toi = rHit ? (rHit.timeOfImpact ?? rHit.toi) : null;
      if (Number.isFinite(toi) && toi > 0.05 && toi < best) {
        best = toi;
      }
    } catch (_) {}
  }

  for (const b of worldBoxes) {
    if ((b.type && b.type !== 'solid') || b.solid === false) continue;
    if (b.maxY - b.minY < 1.5) continue;
    let t0 = 0, t1 = best, ok = true;
    for (let k = 0; k < 3 && ok; k++) {
      const o = k === 0 ? origin.x : k === 1 ? origin.y : origin.z, d = k === 0 ? direction.x : k === 1 ? direction.y : direction.z;
      const lo = k === 0 ? b.minX : k === 1 ? b.minY : b.minZ, hi = k === 0 ? b.maxX : k === 1 ? b.maxY : b.maxZ;
      if (Math.abs(d) < 1e-8) { if (o < lo || o > hi) ok = false; }
      else { let a = (lo - o) / d, c = (hi - o) / d; if (a > c) [a, c] = [c, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, c); if (t0 > t1) ok = false; }
    }
    if (ok && t0 < best) best = t0;
  }

  if (hitEntities) {
    const checkEntitySphere = (ex, ey, ez, radius) => {
      const dx = ex - origin.x, dy = ey - origin.y, dz = ez - origin.z;
      const proj = dx * direction.x + dy * direction.y + dz * direction.z;
      if (proj <= 0 || proj >= best) return;
      const distSq = (dx * dx + dy * dy + dz * dz) - proj * proj;
      if (distSq <= radius * radius) best = proj;
    };
    for (const n of npcs) {
      if (n.spawned === false) continue;
      const ey = (typeof n.y === 'number' ? n.y : groundHeight(n.x, n.z)) + 1.0;
      checkEntitySphere(n.x, ey, n.z, 1.3);
    }
    for (const c of AO.cops) {
      if (c.hp <= 0) continue;
      const ey = (typeof c.y === 'number' ? c.y : groundHeight(c.x, c.z)) + 1.0;
      checkEntitySphere(c.x, ey, c.z, 1.3);
    }
    for (const c of AO.cars) {
      if (c.hp <= 0) continue;
      const ey = (typeof c.y === 'number' ? c.y : groundHeight(c.x, c.z)) + 1.1;
      checkEntitySphere(c.x, ey, c.z, 2.6);
    }
  }

  let previous = 0;
  for (let s = 6; s <= best + 6; s += 6) {
    const end = Math.min(s, best);
    if (origin.y + direction.y * end < groundHeight(origin.x + direction.x * end, origin.z + direction.z * end)) {
      let lo = previous, hi = end;
      for (let i = 0; i < 6; i++) {
        const m = (lo + hi) / 2;
        if (origin.y + direction.y * m < groundHeight(origin.x + direction.x * m, origin.z + direction.z * m)) hi = m;
        else lo = m;
      }
      return hi;
    }
    previous = end;
    if (end >= best) break;
  }
  return best;
}

function impact(x, y, z) {
  spawnParticles(x, y + 0.3, z, 0xffb347, 4, 6);
  if (Math.random() < 0.3) spawnParticles(x, y + 0.2, z, 0x8a7a66, 3, 4);
  for (const n of npcs) {
    if (n.spawned === false) continue;
    const ny = typeof n.y === 'number' ? n.y : groundHeight(n.x, n.z);
    if (Math.hypot(n.x - x, n.z - z) < 3.4 && Math.abs(ny - y) < 6) {
      damageNpc(n, 30, Math.atan2(n.x - x, n.z - z));
    }
  }
  for (const c of AO.cops.slice()) {
    if (c.hp <= 0) continue;
    const cy = typeof c.y === 'number' ? c.y : groundHeight(c.x, c.z);
    if (Math.hypot(c.x - x, c.z - z) < 3.4 && Math.abs(cy - y) < 6) hurtCop(c, 34);
  }
  for (const c of AO.cars) {
    if (c.hp <= 0) continue;
    const cy = typeof c.y === 'number' ? c.y : groundHeight(c.x, c.z);
    if (Math.hypot(c.x - x, c.z - z) < 4.5 && Math.abs(cy - y) < 6) {
      c.hp -= 40;
      spawnParticles(c.x, cy + 1, c.z, 0xf97316, 5, 6);
    }
  }
  if (typeof hooks.damageVehicle === 'function') {
    hooks.damageVehicle(x, y, z, 4.5, 35);
  }
}

function getTracer() {
  if (!tracerMat) {
    tracerMat = new THREE.LineBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.9 });
    for (let i = 0; i < TRACER_POOL_SIZE; i++) {
      const positions = new Float32Array(6);
      const geo = new THREE.BufferGeometry();
      const attr = new THREE.BufferAttribute(positions, 3);
      attr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', attr);
      const line = new THREE.Line(geo, tracerMat);
      line.visible = false;
      line.frustumCulled = false;
      worldRoot.add(line);
      tracerPool.push({ line, geo, attr, positions, life: 0 });
    }
  }
  const item = tracerPool[tracerCursor];
  tracerCursor = (tracerCursor + 1) % TRACER_POOL_SIZE;
  return item;
}

let gunTimerInternal = 0;
function weaponHit(origin,dir,range){
  const solid=rayHit(origin,dir,range,true);
  return hitTree(origin,dir,solid,scene,worldBoxes,
    distance=>hitWindow(origin,dir,Math.min(distance,solid<range?solid+.3:range)));
}

function fireCannon(dt) {
  if (!jetState.specs.hasWeapons) return;
  gunTimerInternal -= dt;
  if (gunTimerInternal > 0) return;
  gunTimerInternal = 1 / 17;
  jetState.muzzle = 0.05;
  for (const s of [-1, 1]) {
    _vOrigin.set(s * 1.15, -0.15, 2.8).applyQuaternion(jetState.q).add(jetState.pos);
    _vDir.copy(Z_FORWARD).applyQuaternion(jetState.q);
    _vDir.x += (Math.random() - 0.5) * 0.008;
    _vDir.y += (Math.random() - 0.5) * 0.008;
    _vDir.normalize();
    const distance = weaponHit(_vOrigin,_vDir,900);
    _vStart.copy(_vOrigin).addScaledVector(_vDir, Math.min(14, distance));
    _vEnd.copy(_vOrigin).addScaledVector(_vDir, Math.min(distance, 170));
    const tr = getTracer();
    const p = tr.positions;
    p[0] = _vStart.x; p[1] = _vStart.y; p[2] = _vStart.z;
    p[3] = _vEnd.x;   p[4] = _vEnd.y;   p[5] = _vEnd.z;
    tr.attr.needsUpdate = true;
    tr.line.visible = true;
    tr.life = 0.07;
    if (distance < 900) {
      _vHitPos.copy(_vOrigin).addScaledVector(_vDir, distance);
      impact(_vHitPos.x, _vHitPos.y, _vHitPos.z);
    }
  }
  sfx.playAt('jetshoot', jetState.pos, 0.35, 0.93 + Math.random() * 0.14);
}

function makeBombMesh() {
  if (!sharedBombMat) {
    sharedBombMat = material(0x3a4234, { metalness: 0.4, roughness: 0.5 });
    sharedBombBodyGeo = new THREE.CylinderGeometry(0.38, 0.38, 2.6, 12);
    sharedBombBodyGeo.rotateX(Math.PI / 2);
    sharedBombConeGeo = new THREE.ConeGeometry(0.38, 1, 12);
    sharedBombConeGeo.rotateX(Math.PI / 2);
  }
  const group = new THREE.Group();
  group.add(new THREE.Mesh(sharedBombBodyGeo, sharedBombMat));
  const cone = new THREE.Mesh(sharedBombConeGeo, sharedBombMat);
  cone.position.z = 1.8;
  group.add(cone);
  return group;
}

export function spawnNetBomb(x, y, z, vx, vy, vz) {
  const group = makeBombMesh();
  const position = new THREE.Vector3(x, y, z), velocity = new THREE.Vector3(vx, vy, vz);
  group.position.copy(position);
  scene.add(group);
  bombs.push({ mesh: group, position, velocity, life: 0 });
}

export function dropNuke() {
  if (!jetState.flying) return false;
  if (!jetState.specs.hasWeapons) {
    pushFeed('COMMERCIAL AIRLINER IS NOT EQUIPPED WITH WEAPONS', 'border-l-amber-400');
    return false;
  }
  if (jetState.nukes <= 0) { pushFeed('OUT OF NUKES — LAND AT THE REDROCK AIR BASE OR LAX TO REARM', 'border-l-amber-400'); return false; }
  if (jetState.nukeCooldown > 0) return false;
  jetState.nukes--; jetState.nukeCooldown = 1.5;
  _vOrigin.set(0, -1.9, 0.6).applyQuaternion(jetState.q).add(jetState.pos);
  _vDir.copy(Z_FORWARD).applyQuaternion(jetState.q).multiplyScalar(jetState.speed);
  spawnNetBomb(_vOrigin.x, _vOrigin.y, _vOrigin.z, _vDir.x, _vDir.y, _vDir.z);
  hooks.mpWorldEvent({ t: 'nuke', x: _vOrigin.x, y: _vOrigin.y, z: _vOrigin.z, vx: _vDir.x, vy: _vDir.y, vz: _vDir.z });
  sfx.playAt('dive', _vOrigin, 0.62); pushFeed('☢ NUKE AWAY — GET CLEAR!', 'border-l-red-500'); return true;
}

function boom(position, scale, particleCount = 8, life = 1.3) {
  while (effects.length >= 24) {
    const oldFx = effects.shift();
    scene.remove(oldFx.mesh);
    if (oldFx.mesh.material) oldFx.mesh.material.dispose();
  }
  spawnExplosionSprite(position, scale, life, 0xffffff, 0.98);
  if (typeof spawnParticles === 'function' && particleCount > 0) {
    [0xf97316, 0xfacc15, 0xef4444, 0x4b5563].forEach(c => spawnParticles(position.x, position.y, position.z, c, particleCount, 16));
  }
  sfx.explosion(position);
  hooks.npcBlast?.(position);
}

function triggerWorldShake(power, duration) {
  const cur = nukeShakeActive && nukeShakeLife > 0
    ? nukeShakePower * Math.max(0, 1 - nukeShakeTime / nukeShakeLife)
    : 0;
  nukeShakePower = Math.max(cur, power);
  nukeShakeLife = Math.max(nukeShakeActive ? Math.max(0, nukeShakeLife - nukeShakeTime) : 0, duration);
  nukeShakeTime = 0;
  nukeShakeActive = true;
}

function getCurrentShake() {
  if (!nukeShakeActive || nukeShakeLife <= 0) return 0;
  const k = Math.max(0, 1 - nukeShakeTime / nukeShakeLife);
  return nukeShakePower * Math.pow(k, 1.35);
}

function ensureNukePool() {
  if (nukeWavePool.length === 0) {
    for (let i = 0; i < NUKE_WAVE_POOL_SIZE; i++) {
      const domeGeo = new THREE.SphereGeometry(1, 20, 12);
      const domeMat = new THREE.MeshBasicMaterial({
        color: 0xfff6d1,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false
      });
      const dome = new THREE.Mesh(domeGeo, domeMat);
      dome.frustumCulled = false;
      dome.scale.setScalar(0.1);
      dome.renderOrder = 12;
      dome.visible = true;      
      scene.add(dome);

      const ringGeo = new THREE.RingGeometry(0.72, 1.0, 32);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xffd266,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.frustumCulled = false;
      ring.scale.setScalar(0.1);
      ring.renderOrder = 11;
      ring.visible = true;
      scene.add(ring);

      nukeWavePool.push({
        dome, domeGeo, domeMat,
        ring, ringGeo, ringMat,
        active: false,
        warmupFrames: 2,
        time: 0,
        life: 2.6
      });
    }
  }
  if (!nukeFlashEl && typeof document !== 'undefined' && document.body) {
    nukeFlashEl = document.createElement('div');
    nukeFlashEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:35;display:none;opacity:0;background:radial-gradient(circle,#ffffff 0%,#fff6cc 45%,#ffd266 100%);will-change:opacity;';
    document.body.appendChild(nukeFlashEl);
  }
}

function hideNukeEffects() {
  for (const w of nukeWavePool) {
    w.active = false;
    w.time = 0;
    w.dome.visible = false;
    w.domeMat.opacity = 0;
    w.ring.visible = false;
    w.ringMat.opacity = 0;
  }
  nukeFlashOpacity = 0;
  nukeFlashTime = 0;
  if (nukeFlashEl) {
    nukeFlashEl.style.opacity = '0';
    nukeFlashEl.style.display = 'none';
  }
  nukeShakeActive = false;
  nukeShakePower = 0;
  nukeShakeTime = 0;
  nukeShakeLife = 0;
  if (fxFlashLight && fxFlashLight.userData && fxFlashLight.userData.flashToken === nukeLightToken) {
    fxFlashLight.intensity = 0;
    if (fxFlashLight.userData.origColor !== undefined) {
      fxFlashLight.color.setHex(fxFlashLight.userData.origColor);
    }
  }
}

function spawnNukeWave(position) {
  ensureNukePool();
  const w = nukeWavePool[nukeWaveCursor];
  nukeWaveCursor = (nukeWaveCursor + 1) % nukeWavePool.length;
  w.active = true;
  w.warmupFrames = 0;
  w.time = 0;
  w.life = 2.6;
  w.dome.position.copy(position);
  w.dome.scale.setScalar(20);
  w.domeMat.opacity = 0.9;
  w.dome.visible = true;
  const ry = Math.max(position.y, groundHeight(position.x, position.z) + 1.5);
  w.ring.position.set(position.x, ry, position.z);
  w.ring.scale.setScalar(24);
  w.ringMat.opacity = 0.85;
  w.ring.visible = true;

  nukeFlashTime = 0;
  nukeFlashLife = 2.2;
  nukeFlashOpacity = 0.96;
  if (nukeFlashEl) {
    nukeFlashEl.style.display = 'block';
    nukeFlashEl.style.opacity = '0.96';
  }

  if (fxFlashLight) {
    if (!fxFlashLight.userData) fxFlashLight.userData = {};
    if (fxFlashLight.userData.origColor === undefined) {
      fxFlashLight.userData.origColor = fxFlashLight.color.getHex();
    }
    fxFlashLight.color.setHex(0xfff5d6);
    fxFlashLight.position.set(position.x, position.y + 30, position.z);
    nukeLightPeak = Math.max(fxFlashLight.userData.baseIntensity || 2800, 2800);
    fxFlashLight.intensity = nukeLightPeak;
    nukeLightToken = (fxFlashLight.userData.flashToken = (fxFlashLight.userData.flashToken || 0) + 1);
  }

  triggerWorldShake(1.0, 2.8);
  if (typeof flashEdge === 'function') flashEdge('rgba(255,255,255,.95)');
  sfx.playAt('blast', position, 1.48, 0.61);
}

function updateNukeEffects(dt) {
  for (const w of nukeWavePool) {
    if (w.warmupFrames > 0) {
      w.warmupFrames--;
      if (w.warmupFrames <= 0 && !w.active) {
        w.dome.visible = false;
        w.ring.visible = false;
      }
      continue;
    }
    if (!w.active) continue;
    w.time += dt;
    const k = Math.min(1, w.time / w.life);
    const ease = 1 - Math.pow(1 - k, 2.1);
    w.dome.scale.setScalar(20 + 1630 * ease);
    w.domeMat.opacity = Math.max(0, 0.9 * (1 - k * k));
    w.ring.scale.setScalar(24 + 1780 * ease);
    w.ringMat.opacity = Math.max(0, 0.85 * (1 - k));
    if (k >= 1) {
      w.active = false;
      w.dome.visible = false;
      w.ring.visible = false;
    }
  }

  if (nukeFlashOpacity > 0) {
    nukeFlashTime += dt;
    const fk = Math.min(1, nukeFlashTime / nukeFlashLife);
    nukeFlashOpacity = Math.max(0, 0.96 * Math.pow(1 - fk, 1.8));
    if (nukeFlashEl) {
      nukeFlashEl.style.opacity = String(nukeFlashOpacity);
      if (nukeFlashOpacity <= 0.002) {
        nukeFlashEl.style.display = 'none';
        nukeFlashOpacity = 0;
      }
    }
    if (fxFlashLight && fxFlashLight.userData && fxFlashLight.userData.flashToken === nukeLightToken) {
      fxFlashLight.intensity = Math.max(0, nukeLightPeak * Math.max(0, 1 - fk));
      if (fk >= 1 && fxFlashLight.userData.origColor !== undefined) {
        fxFlashLight.color.setHex(fxFlashLight.userData.origColor);
      }
    }
  }

  if (nukeShakeActive) {
    nukeShakeTime += dt;
    if (nukeShakeTime >= nukeShakeLife) {
      nukeShakeActive = false;
      nukeShakePower = 0;
      nukeShakeTime = 0;
      nukeShakeLife = 0;
    }
  }
}

const NUKE_RADIUS = 280;
function detonateBomb(position) {
  const radius = NUKE_RADIUS;
  try { boom(position, 4.5, 8, 2.3); } catch (_) {}
  try { spawnNukeWave(position); } catch (_) {}
  if (Array.isArray(npcs)) {
    for (const n of npcs.slice()) {
      if (!n || n.spawned === false || !Number.isFinite(n.x) || !Number.isFinite(n.z)) continue;
      const ny = typeof n.y === 'number' && Number.isFinite(n.y) ? n.y : groundHeight(n.x, n.z);
      if (Math.hypot(n.x - position.x, ny - position.y, n.z - position.z) < radius) {
        try { damageNpc(n, 1000, Math.atan2(n.x - position.x, n.z - position.z)); } catch (_) {}
      }
    }
  }
  if (AO && Array.isArray(AO.cops)) {
    for (const c of AO.cops.slice()) {
      if (!c || c.hp <= 0 || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
      const cy = typeof c.y === 'number' && Number.isFinite(c.y) ? c.y : groundHeight(c.x, c.z);
      if (Math.hypot(c.x - position.x, cy - position.y, c.z - position.z) < radius) {
        try { hurtCop(c, 1000); } catch (_) {}
      }
    }
  }
  if (AO && Array.isArray(AO.cars)) {
    for (const c of AO.cars.slice()) {
      if (!c || c.hp <= 0 || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
      const cy = typeof c.y === 'number' && Number.isFinite(c.y) ? c.y : groundHeight(c.x, c.z);
      if (Math.hypot(c.x - position.x, cy - position.y, c.z - position.z) < radius) {
        c.hp = 0;
      }
    }
  }
  if (!jetState.flying && player && player.y > -1.2 &&
      Math.hypot(player.x - position.x, player.y - position.y, player.z - position.z) < radius) {
    try { if (typeof hooks.hurtPlayer === 'function') hooks.hurtPlayer(1000); } catch (_) {}
    try { if (typeof hooks.killPlayer === 'function') hooks.killPlayer(); } catch (_) {}
  }
}

function ensureMissileAssets() {
  if (sharedMissileBodyGeo) return;
  sharedMissileBodyGeo = new THREE.CylinderGeometry(0.16, 0.16, 3.0, 8);
  sharedMissileBodyGeo.rotateX(Math.PI / 2);
  sharedMissileConeGeo = new THREE.ConeGeometry(0.16, 0.9, 8);
  sharedMissileConeGeo.rotateX(Math.PI / 2);
  sharedMissileExhaustGeo = new THREE.ConeGeometry(0.22, 1.8, 8);
  sharedMissileExhaustGeo.rotateX(-Math.PI / 2);
  sharedMissileBodyMat = material(0xe5e7eb, { metalness: 0.5, roughness: 0.35 });
  sharedMissileConeMat = material(0xdc2626, { metalness: 0.35, roughness: 0.4 });
  sharedMissileExhaustMat = basic(0xffa033, { transparent: true, opacity: 0.9, depthWrite: false });
}

function makeMissileMesh() {
  ensureMissileAssets();
  const group = new THREE.Group();
  group.add(new THREE.Mesh(sharedMissileBodyGeo, sharedMissileBodyMat));
  const cone = new THREE.Mesh(sharedMissileConeGeo, sharedMissileConeMat);
  cone.position.z = 1.95;
  group.add(cone);
  const flame = new THREE.Mesh(sharedMissileExhaustGeo, sharedMissileExhaustMat);
  flame.position.z = -2.4;
  group.add(flame);
  return group;
}

function detonateMissile(pos) {
  const radius = 22;
  try { boom(pos, 1.35, 5); } catch (_) {}
  blastWindows(pos,radius);
  hooks.structureBlast?.(pos,'missile',radius);
  hooks.vehicleBlast?.(pos,null,radius);
  hooks.npcBlast?.(pos,radius);
  if (fxFlashLight && nukeFlashOpacity <= 0.08) {
    if (!fxFlashLight.userData) fxFlashLight.userData = {};
    if (fxFlashLight.userData.origColor === undefined) {
      fxFlashLight.userData.origColor = fxFlashLight.color.getHex();
    }
    fxFlashLight.color.setHex(0xffb347);
    fxFlashLight.position.set(pos.x, pos.y + 4, pos.z);
    fxFlashLight.intensity = fxFlashLight.userData.baseIntensity || 1600;
    const tok = (fxFlashLight.userData.flashToken = (fxFlashLight.userData.flashToken || 0) + 1);
    scheduleTimeout(() => {
      if (fxFlashLight && fxFlashLight.userData && fxFlashLight.userData.flashToken === tok) {
        fxFlashLight.intensity = 0;
        if (fxFlashLight.userData.origColor !== undefined) {
          fxFlashLight.color.setHex(fxFlashLight.userData.origColor);
        }
      }
    }, 180);
  }
  triggerWorldShake(0.32, 0.45);
  if (hooks.mpIsGuest()) return;
  if (Array.isArray(npcs)) {
    for (const n of npcs.slice()) {
      if (!n || n.spawned === false || !Number.isFinite(n.x) || !Number.isFinite(n.z)) continue;
      const ny = typeof n.y === 'number' && Number.isFinite(n.y) ? n.y : groundHeight(n.x, n.z);
      if (Math.hypot(n.x - pos.x, ny - pos.y, n.z - pos.z) < radius) {
        try { damageNpc(n, 250, Math.atan2(n.x - pos.x, n.z - pos.z)); } catch (_) {}
      }
    }
  }
  if (AO && Array.isArray(AO.cops)) {
    for (const c of AO.cops.slice()) {
      if (!c || c.hp <= 0 || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
      const cy = typeof c.y === 'number' && Number.isFinite(c.y) ? c.y : groundHeight(c.x, c.z);
      if (Math.hypot(c.x - pos.x, cy - pos.y, c.z - pos.z) < radius) {
        try { hurtCop(c, 250); } catch (_) {}
      }
    }
  }
  if (AO && Array.isArray(AO.cars)) {
    for (const c of AO.cars.slice()) {
      if (!c || c.hp <= 0 || !Number.isFinite(c.x) || !Number.isFinite(c.z)) continue;
      const cy = typeof c.y === 'number' && Number.isFinite(c.y) ? c.y : groundHeight(c.x, c.z);
      if (Math.hypot(c.x - pos.x, cy - pos.y, c.z - pos.z) < radius) {
        c.hp = Math.max(0, c.hp - 250);
      }
    }
  }
  if (typeof hooks.damageVehicle === 'function') {
    try { hooks.damageVehicle(pos.x, pos.y, pos.z, radius, 250); } catch (_) {}
  }
}

export function fireMissile(controlled = false) {
  if (guided) return false;
  if (!jetState.flying) return false;
  if (!jetState.specs.hasWeapons) {
    pushFeed('COMMERCIAL AIRLINER IS NOT EQUIPPED WITH WEAPONS', 'border-l-amber-400');
    return false;
  }
  if (missileCooldown > 0) return false;
  missileCooldown = 0.22;
  missileSide = -missileSide;

  while (missiles.length >= MAX_MISSILES) {
    const oldest = missiles.shift();
    scene.remove(oldest.mesh);
  }

  _vMissileOffset.set(missileSide * (jet.userData.fighter ? 3.46 : 6.25), -0.15, jet.userData.fighter ? 0.4 : 2.8).applyQuaternion(jetState.q).add(jetState.pos);
  const pos = _vMissileOffset.clone();
  const dir = Z_FORWARD.clone().applyQuaternion(jetState.q).normalize();
  const speed = controlled ? 145 : Math.max(280, jetState.speed + 240);

  const mesh = makeMissileMesh();
  mesh.position.copy(pos);
  mesh.quaternion.setFromUnitVectors(Z_FORWARD, dir);
  scene.add(mesh);

  const missile = { mesh, pos, dir, speed, life: 0, maxLife: controlled ? 9 : 3, smokeTimer: 0 };
  missile.seq = ++missileSeq;
  missiles.push(missile);
  if (controlled) {
    guided = missile;
    jetState.sx = jetState.sy = 0;
    pushFeed('MISSILE CAM • MOUSE / WASD TO STEER • RELEASE CONTROLS TO LOCK', 'border-l-sky-400');
  }
  sfx.playAt('nitro', pos, 0.57, 1.34);
  return true;
}

function updateMissiles(dt) {
  for (const [key,m] of remoteMissiles) {
    m.age += dt;
    if (m.age > 1 || !hooks.mpActive()) {
      m.mesh.removeFromParent();
      remoteMissiles.delete(key);
    } else if (m.age < .2) m.mesh.position.addScaledVector(m.velocity,dt);
  }
  for (let i = missiles.length - 1; i >= 0; i--) {
    const m = missiles[i];
    m.life += dt;
    if (!Number.isFinite(m.pos.x) || !Number.isFinite(m.pos.y) || !Number.isFinite(m.pos.z) || m.pos.y < -150) {
      scene.remove(m.mesh);
      missiles.splice(i, 1);
      continue;
    }
    if (m === guided) steerMissile(m, dt);
    const stepDist = m.speed * dt;
    if (stepDist > 0) {
      const hit = weaponHit(m.pos,m.dir,stepDist);
      if (hit < stepDist) {
        _vMissileImpact.copy(m.pos).addScaledVector(m.dir, hit);
        const impactPos = _vMissileImpact.clone();
        scene.remove(m.mesh);
        missiles.splice(i, 1);
        missileImpact(m, impactPos);
        continue;
      }
      _vMissileMove.copy(m.dir).multiplyScalar(stepDist);
      m.pos.add(_vMissileMove);
      m.mesh.position.copy(m.pos);
    }
    m.smokeTimer -= dt;
    if (m.smokeTimer <= 0) {
      m.smokeTimer = 0.045;
      if (typeof spawnParticles === 'function') {
        spawnParticles(m.pos.x, m.pos.y, m.pos.z, Math.random() < 0.35 ? 0xffa033 : 0xd1d5db, 1, 2);
      }
    }
    if (m.life >= m.maxLife) {
      const endPos = m.pos.clone();
      scene.remove(m.mesh);
      missiles.splice(i, 1);
      missileImpact(m, endPos);
    }
  }
}

function ensureGoldFlashPool() {
  if (goldFlash) return goldFlash;
  const sphereGeo = new THREE.SphereGeometry(1, 18, 10);
  const sphereMat = new THREE.MeshBasicMaterial({
    color: 0xffe066,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.BackSide,
    fog: false
  });
  const sphere = new THREE.Mesh(sphereGeo, sphereMat);
  sphere.frustumCulled = false;
  sphere.scale.setScalar(0.1);
  sphere.renderOrder = 10;
  sphere.visible = true;
  scene.add(sphere);

  const ringGeo = new THREE.CylinderGeometry(1, 1, 120, 24, 1, true);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x60a5fa,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.FrontSide,
    fog: false
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.frustumCulled = false;
  ring.scale.set(0.1, 1, 0.1);
  ring.renderOrder = 9;
  ring.visible = true;
  scene.add(ring);

  let flashEl = null;
  if (typeof document !== 'undefined' && document.body) {
    flashEl = document.createElement('div');
    flashEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:30;display:none;opacity:0;background:#ffe89e;will-change:opacity;';
    document.body.appendChild(flashEl);
  }

  goldFlash = {
    sphere, sphereGeo, sphereMat,
    ring, ringGeo, ringMat,
    flashEl,
    active: false,
    warmupFrames: 2,
    time: 0,
    life: 1.35,
    lightToken: -1,
    lightPeak: 1600
  };
  return goldFlash;
}

function spawnGoldWorldFlash(position) {
  const gf = ensureGoldFlashPool();
  gf.active = true;
  gf.warmupFrames = 0;
  gf.time = 0;
  gf.sphere.position.copy(position);
  gf.sphere.scale.setScalar(12);
  gf.sphereMat.opacity = 0.52;
  gf.sphere.visible = true;
  gf.ring.position.copy(position);
  gf.ring.scale.set(16, 1, 16);
  gf.ringMat.opacity = 0.45;
  gf.ring.visible = true;
  if (gf.flashEl) {
    gf.flashEl.style.display = 'block';
    gf.flashEl.style.opacity = '0.55';
  }
  if (fxFlashLight) {
    if (!fxFlashLight.userData) fxFlashLight.userData = {};
    if (fxFlashLight.userData.origColor === undefined) {
      fxFlashLight.userData.origColor = fxFlashLight.color.getHex();
    }
    fxFlashLight.color.setHex(0xffdf70);
    fxFlashLight.position.copy(position);
    gf.lightPeak = Math.max(fxFlashLight.userData.baseIntensity || 1600, 1600);
    fxFlashLight.intensity = gf.lightPeak;
    gf.lightToken = (fxFlashLight.userData.flashToken = (fxFlashLight.userData.flashToken || 0) + 1);
  }
  flashEdge('rgba(255,215,64,.8)');
}

function hideGoldFlash() {
  if (!goldFlash) return;
  goldFlash.active = false;
  goldFlash.time = 0;
  goldFlash.sphere.visible = false;
  goldFlash.sphereMat.opacity = 0;
  goldFlash.ring.visible = false;
  goldFlash.ringMat.opacity = 0;
  if (goldFlash.flashEl) {
    goldFlash.flashEl.style.opacity = '0';
    goldFlash.flashEl.style.display = 'none';
  }
  if (fxFlashLight && fxFlashLight.userData && fxFlashLight.userData.flashToken === goldFlash.lightToken) {
    fxFlashLight.intensity = 0;
    if (fxFlashLight.userData.origColor !== undefined) {
      fxFlashLight.color.setHex(fxFlashLight.userData.origColor);
    }
  }
}

function updateGoldFlash(dt) {
  if (!goldFlash) return;
  if (goldFlash.warmupFrames > 0) {
    goldFlash.warmupFrames--;
    if (goldFlash.warmupFrames <= 0 && !goldFlash.active) {
      goldFlash.sphere.visible = false;
      goldFlash.ring.visible = false;
    }
    return;
  }
  if (!goldFlash.active) return;
  goldFlash.time += dt;
  const k = Math.min(1, goldFlash.time / goldFlash.life);
  const easeOut = 1 - Math.pow(1 - k, 2.2);
  goldFlash.sphere.scale.setScalar(12 + 2800 * easeOut);
  goldFlash.sphereMat.opacity = Math.max(0, 0.52 * (1 - k));
  const rr = 16 + 3000 * easeOut;
  goldFlash.ring.scale.set(rr, 1, rr);
  goldFlash.ringMat.opacity = Math.max(0, 0.45 * (1 - k));
  if (fxFlashLight && fxFlashLight.userData && fxFlashLight.userData.flashToken === goldFlash.lightToken) {
    fxFlashLight.intensity = Math.max(0, goldFlash.lightPeak * (1 - Math.min(1, k * 2.0)));
  }
  if (goldFlash.flashEl) {
    const op = Math.max(0, 0.55 * (1 - Math.min(1, k * 3.6)));
    goldFlash.flashEl.style.opacity = String(op);
    if (op <= 0.001) goldFlash.flashEl.style.display = 'none';
  }
  if (k >= 1) hideGoldFlash();
}

function setJetGold(on, withFlash = true, withWarp = withFlash) {
  const _wasGoldJet = goldJetActive;
  goldJetActive = !!on;
  syncJetSpeedCaps();
  if (!_wasGoldJet && goldJetActive && withWarp && jetState.flying && jetState.type === 'jet' && !jetState.dead) {
    triggerGoldWarpLunge();
  }
  const paintMats = jet && jet.userData ? jet.userData.paintMats : null;
  const whiteTex = jet && jet.userData ? jet.userData.whiteTex : null;
  if (paintMats) {
    for (const entry of paintMats) {
      const m = entry.mat;
      if (goldJetActive) {
        m.color.setHex(entry.gold.color);
        if (m.emissive) m.emissive.setHex(entry.gold.emissive);
        if ('emissiveIntensity' in m) m.emissiveIntensity = entry.gold.emissiveIntensity;
        m.metalness = entry.gold.metalness;
        m.roughness = entry.gold.roughness;
        if (entry.hasMaps && whiteTex) {
          const mapsChanged = (!m.metalnessMap || !m.roughnessMap || (entry.origMap && !m.map));
          if (entry.origMap) m.map = whiteTex;
          m.metalnessMap = whiteTex;
          m.roughnessMap = whiteTex;
          if (mapsChanged) m.needsUpdate = true;
        }
        if ('envMapIntensity' in m) m.envMapIntensity = entry.gold.envMapIntensity;
      } else {
        m.color.setHex(entry.origColor);
        if (entry.origMap) m.map = entry.origMap;
        if (m.emissive) m.emissive.setHex(entry.origEmissive);
        if ('emissiveIntensity' in m) m.emissiveIntensity = entry.origEmissiveIntensity;
        m.metalness = entry.origMetalness;
        m.roughness = entry.origRoughness;
        if (entry.hasMaps) {
          const mapsChanged = ((!!m.metalnessMap !== !!entry.origMetalnessMap) || (!!m.roughnessMap !== !!entry.origRoughnessMap));
          m.metalnessMap = entry.origMetalnessMap;
          m.roughnessMap = entry.origRoughnessMap;
          if (mapsChanged) m.needsUpdate = true;
        }
        if ('envMapIntensity' in m) m.envMapIntensity = entry.origEnvMapIntensity;
      }
    }
  }
  const abGlowMat = jet && jet.userData ? jet.userData.abGlowMat : null;
  if (abGlowMat) abGlowMat.color.setHex(goldJetActive ? 0x38bdf8 : 0xff7a18);
  const blades = jet && jet.userData ? jet.userData.flameBlades : null;
  if (blades && blades.length) {
    const useBlue = goldJetActive && flameTexturesBlue.length > 0;
    const texSet = useBlue ? flameTexturesBlue : flameTextures;
    const blueTints = [0xffffff, 0x93c5fd, 0xdbeafe];
    for (let i = 0; i < blades.length; i++) {
      const blade = blades[i];
      if (texSet.length) {
        blade.texIdx = i % texSet.length;
        blade.mat.map = texSet[blade.texIdx];
      }
      blade.mat.color.setHex(goldJetActive ? blueTints[i % blueTints.length] : (blade.origTint ?? 0xffffff));
    }
  }
  if (withFlash) {
    if (goldJetActive) {
      spawnGoldWorldFlash(jetState.pos);
      [0xffd700, 0xfacc15, 0x38bdf8, 0x60a5fa].forEach(c => spawnParticles(jetState.pos.x, jetState.pos.y, jetState.pos.z, c, 4, 20));
      sfx.playAt('pickup', jetState.pos, 0.77);
      pushFeed('METALLIC GOLD JET \u2014 BLUE THRUSTERS ENGAGED', 'border-l-amber-400');
    } else {
      sfx.playAt('miss', jetState.pos, 0.59);
      pushFeed('STANDARD STEALTH LIVERY RESTORED', 'border-l-sky-400');
    }
  }
}

function initJetSmoke() {
  if (smokeMesh) return smokeMesh;
  const geo = new THREE.IcosahedronGeometry(1, 0);
  const mat = new THREE.MeshBasicMaterial({
    color: 0x101116,
    transparent: true,
    opacity: 0.48,
    depthWrite: false
  });
  smokeMesh = new THREE.InstancedMesh(geo, mat, SMOKE_POOL_SIZE);
  smokeMesh.frustumCulled = false;
  smokeMesh.castShadow = false;
  smokeMesh.receiveShadow = false;
  smokeMesh.renderOrder = 1;
  for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
    smokeMesh.setMatrixAt(i, _smokeZero);
    smokeLife[i] = 0;
    smokeAge[i] = 0;
  }
  smokeMesh.instanceMatrix.needsUpdate = true;
  smokeActiveCount = 0;
  smokeCursor = 0;
  smokeEmitTimer = 0;
  scene.add(smokeMesh);
  return smokeMesh;
}

function resetJetSmoke() {
  smokeActiveCount = 0;
  smokeCursor = 0;
  smokeEmitTimer = 0;
  if (!smokeMesh) return;
  for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
    smokeLife[i] = 0;
    smokeAge[i] = 0;
    smokeMesh.setMatrixAt(i, _smokeZero);
  }
  smokeMesh.instanceMatrix.needsUpdate = true;
}

function spawnJetSmokePuff(hovering) {
  const i = smokeCursor;
  smokeCursor = (smokeCursor + 1) % SMOKE_POOL_SIZE;
  if (smokeLife[i] <= 0) smokeActiveCount++;
  smokeNozzleSide = -smokeNozzleSide;
  const outlet = jet.userData.exhausts[0].position;
  _smokeOffset.set(
    smokeNozzleSide * Math.abs(outlet.x) + (Math.random() - 0.5) * 0.35,
    outlet.y + (Math.random() - 0.5) * 0.25,
    outlet.z - 1.35
  ).applyQuaternion(jetState.q);
  smokePx[i] = jetState.pos.x + _smokeOffset.x;
  smokePy[i] = jetState.pos.y + _smokeOffset.y;
  smokePz[i] = jetState.pos.z + _smokeOffset.z;
  smokeVx[i] = (Math.random() - 0.5) * 2.0;
  smokeVy[i] = hovering ? (1.8 + Math.random() * 1.4) : (0.6 + Math.random() * 1.2);
  smokeVz[i] = (Math.random() - 0.5) * 2.0;
  smokeAge[i] = 0;
  smokeLife[i] = hovering ? 2.5 : 2.3;
  smokeSize[i] = (hovering ? 0.95 : 1.15) + Math.random() * 0.35;
  smokeRx[i] = Math.random() * Math.PI * 2;
  smokeRy[i] = Math.random() * Math.PI * 2;
  smokeSpin[i] = (Math.random() - 0.5) * 1.4;
}

function updateJetSmoke(dt, emitting) {
  if (!smokeMesh) return;
  let dirty = false;
  if (emitting) {
    const moving = jetState.speed > 12;
    const airborneHover = !jetState.ground && !moving;
    const groundIdle = jetState.ground && jetState.speed < 2 && jetState.throttle < 0.03;
    if (!groundIdle) {
      smokeEmitTimer -= dt;
      const interval = moving ? 0.026 : (airborneHover ? 0.14 : 0.09);
      if (smokeEmitTimer <= 0) {
        smokeEmitTimer = interval;
        spawnJetSmokePuff(!moving);
        dirty = true;
      }
    }
  }
  if (smokeActiveCount === 0 && !dirty) return;
  for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
    const life = smokeLife[i];
    if (life <= 0) continue;
    const age = smokeAge[i] + dt;
    if (age >= life) {
      smokeLife[i] = 0;
      smokeAge[i] = 0;
      smokeActiveCount = Math.max(0, smokeActiveCount - 1);
      smokeMesh.setMatrixAt(i, _smokeZero);
      dirty = true;
      continue;
    }
    smokeAge[i] = age;
    smokePx[i] += smokeVx[i] * dt;
    smokePy[i] += smokeVy[i] * dt;
    smokePz[i] += smokeVz[i] * dt;
    smokeRx[i] += smokeSpin[i] * dt;
    smokeRy[i] += smokeSpin[i] * 0.7 * dt;
    const k = age / life;
    let mult;
    if (k < 0.14) mult = 0.5 + (k / 0.14) * 0.5;
    else if (k < 0.65) mult = 1.0 + ((k - 0.14) / 0.51) * 1.15;
    else mult = 2.15 * Math.max(0, 1 - (k - 0.65) / 0.35);
    const s = smokeSize[i] * mult;
    _smokePos.set(smokePx[i], smokePy[i], smokePz[i]);
    _smokeEuler.set(smokeRx[i], smokeRy[i], 0);
    _smokeQuat.setFromEuler(_smokeEuler);
    _smokeScale.setScalar(s);
    _smokeM4.compose(_smokePos, _smokeQuat, _smokeScale);
    smokeMesh.setMatrixAt(i, _smokeM4);
    dirty = true;
  }
  if (dirty) smokeMesh.instanceMatrix.needsUpdate = true;
}

function clearTransientEntities() {
  clearAllScheduledTimeouts();
  for (let i = bombs.length - 1; i >= 0; i--) {
    scene.remove(bombs[i].mesh);
  }
  bombs.length = 0;

  for (let i = effects.length - 1; i >= 0; i--) {
    scene.remove(effects[i].mesh);
    effects[i].mesh.material.dispose();
  }
  effects.length = 0;

  for (let i = debris.length - 1; i >= 0; i--) {
    scene.remove(debris[i].mesh);
  }
  debris.length = 0;

  for (let i = detachedWings.length - 1; i >= 0; i--) {
    scene.remove(detachedWings[i].mesh);
  }
  detachedWings.length = 0;

  for (let i = nukeWaves.length - 1; i >= 0; i--) {
    const w = nukeWaves[i];
    scene.remove(w.mesh);
    scene.remove(w.light);
    w.geo.dispose();
    w.mat.dispose();
  }
  nukeWaves.length = 0;
  for (let i = missiles.length - 1; i >= 0; i--) {
    scene.remove(missiles[i].mesh);
  }
  guided = missilePress = null;
  missiles.length = 0;
  missileCooldown = 0;
  hideNukeEffects();
  hideGoldFlash();
  resetJetSmoke();

  for (let i = 0; i < tracerPool.length; i++) {
    tracerPool[i].life = 0;
    tracerPool[i].line.visible = false;
  }
}

function updateBombs(dt) {
  const authority = typeof hooks.mpIsGuest === 'function' ? !hooks.mpIsGuest() : true;
  for (let i = bombs.length - 1; i >= 0; i--) {
    const bomb = bombs[i];
    bomb.life = (bomb.life || 0) + dt;
    if (bomb.life > 25 || !Number.isFinite(bomb.position.x) || !Number.isFinite(bomb.position.y) || !Number.isFinite(bomb.position.z) || bomb.position.y < -150) {
      scene.remove(bomb.mesh);
      bombs.splice(i, 1);
      continue;
    }
    bomb.velocity.y -= 18 * dt;
    _vBombMove.copy(bomb.velocity).multiplyScalar(dt);
    const length = _vBombMove.length();
    if (length > 0) {
      _vBombDir.copy(_vBombMove).divideScalar(length);
      const hit = rayHit(bomb.position, _vBombDir, length);
      if (hit < length) {
        _vBombImpact.copy(bomb.position).addScaledVector(_vBombDir, hit);
        const impactPos = _vBombImpact.clone();
        scene.remove(bomb.mesh);
        bombs.splice(i, 1);
        try {
          blastWindows(impactPos,NUKE_RADIUS);
          hooks.structureBlast?.(impactPos,'nuke',NUKE_RADIUS);
          hooks.vehicleBlast?.(impactPos, null, NUKE_RADIUS);
          hooks.npcBlast?.(impactPos,NUKE_RADIUS);
          blastTrees(impactPos,NUKE_RADIUS,worldBoxes,removeSolidBox);
          Physics.markWorldSolidsDirty();
          if (authority) {
            detonateBomb(impactPos);
          } else {
            boom(impactPos, 4.5, 8, 2.3);
            spawnNukeWave(impactPos);
          }
        } catch (err) {
          console.error('[aircraft] nuke detonate error:', err);
        }
        continue;
      }
      bomb.mesh.quaternion.setFromUnitVectors(Z_FORWARD, _vBombDir);
    }
    bomb.position.add(_vBombMove);
    bomb.mesh.position.copy(bomb.position);
  }
  for (let i = effects.length - 1; i >= 0; i--) {
    const fx = effects[i];
    fx.time += dt;
    const k = Math.min(1, fx.time / fx.life);
    const size = 2 + 22 * fx.scale * Math.min(1, k * 1.6);
    if (fx.isSprite) {
      const aspect = explosionAspect || 1;
      fx.mesh.scale.set(size * aspect, size, 1);
      fx.mesh.position.y = Math.max(fx.baseY, fx.groundY + size * 0.36);
      fx.mesh.material.opacity = Math.max(0, (fx.baseOpacity ?? 0.98) * (1 - Math.pow(k, 1.55)));
    } else {
      fx.mesh.scale.setScalar(size);
      fx.mesh.material.opacity = Math.max(0, 0.95 * (1 - k));
    }
    if (k >= 1) {
      scene.remove(fx.mesh);
      fx.mesh.material.dispose();
      effects.splice(i, 1);
    }
  }
  for (let i = debris.length - 1; i >= 0; i--) {
    const d = debris[i];
    d.life -= dt;
    d.vel.y -= 24 * dt;
    d.mesh.position.addScaledVector(d.vel, dt);
    d.mesh.rotation.x += d.rotVel.x * dt;
    d.mesh.rotation.y += d.rotVel.y * dt;
    d.mesh.rotation.z += d.rotVel.z * dt;
    const gh = groundHeight(d.mesh.position.x, d.mesh.position.z);
    if (d.mesh.position.y < gh + 0.25) {
      d.mesh.position.y = gh + 0.25;
      d.vel.y = Math.abs(d.vel.y) * 0.35;
      d.vel.x *= 0.65;
      d.vel.z *= 0.65;
    }
    d.smokeTimer -= dt;
    if (d.smokeTimer <= 0 && d.life > 0.4) {
      d.smokeTimer = 0.14;
      spawnParticles(d.mesh.position.x, d.mesh.position.y, d.mesh.position.z, Math.random() < 0.4 ? 0xf97316 : 0x374151, 2, 4);
    }
    if (d.life <= 0) {
      scene.remove(d.mesh);
      debris.splice(i, 1);
    }
  }
  for (let i = nukeWaves.length - 1; i >= 0; i--) {
    const w = nukeWaves[i];
    w.time += dt;
    const k = w.time / w.life;
    const radius = 20 + 640 * Math.min(1, k * 1.35);
    w.mesh.scale.setScalar(radius);
    w.mat.opacity = Math.max(0, 0.92 * (1 - k * k));
    w.light.intensity = Math.max(0, 1600 * (1 - k));
    if (k >= 1) {
      scene.remove(w.mesh);
      scene.remove(w.light);
      w.geo.dispose();
      w.mat.dispose();
      nukeWaves.splice(i, 1);
    }
  }
  for (let i = 0; i < tracerPool.length; i++) {
    const tr = tracerPool[i];
    if (tr.life > 0) {
      tr.life -= dt;
      if (tr.life <= 0) tr.line.visible = false;
    }
  }
}

// Sweep each section through a solid box to catch impacts between frames.
function aircraftImpact(points, origin, movement, box, radius) {
  for (const offset of points) {
    const start = origin.clone().add(offset);
    let enter = 0, exit = 1;
    const normal = new THREE.Vector3();
    for (const [axis, min, max] of [['x', box.minX, box.maxX], ['y', box.minY, box.maxY], ['z', box.minZ, box.maxZ]]) {
      const delta = movement[axis];
      const low = min - radius, high = max + radius;
      if (Math.abs(delta) < 1e-8) {
        if (start[axis] < low || start[axis] > high) { exit = -1; break; }
        continue;
      }
      const a = (low - start[axis]) / delta, b = (high - start[axis]) / delta;
      const near = Math.min(a, b);
      if (near > enter) {
        enter = near;
        normal.set(0, 0, 0);
        normal[axis] = -Math.sign(delta);
      }
      exit = Math.min(exit, Math.max(a, b));
      if (enter > exit) break;
    }
    if (enter <= exit) return normal;
  }
  return null;
}

const detachedWings = [];
function detachWing(ac, side) {
  if (ac.missingWings.has(side)) return;
  ac.missingWings.add(side);
  const debris = new THREE.Group();
  debris.position.copy(jetState.pos);
  debris.quaternion.copy(jetState.q);
  for (const part of ac.mesh.userData.wingParts[side]) {
    debris.add(part.clone());
    part.visible = false;
  }
  scene.add(debris);
  detachedWings.push({ mesh: debris, velocity: _vForward.clone().multiplyScalar(jetState.speed * 0.55).addScaledVector(_vLeft, side * 8), side, life: 8 });
  jetState.hull = Math.max(1, jetState.hull - 30);
  pushFeed('WING LOST - FLIGHT CONTROL DAMAGED', 'border-l-rose-500');
}

function updateDetachedWings(dt) {
  for (let i = detachedWings.length - 1; i >= 0; i--) {
    const wing = detachedWings[i];
    wing.velocity.y -= 18 * dt;
    wing.mesh.position.addScaledVector(wing.velocity, dt);
    wing.mesh.rotateZ(wing.side * dt * 2);
    wing.mesh.rotateX(dt);
    wing.life -= dt;
    if (wing.life <= 0 || wing.mesh.position.y < groundHeight(wing.mesh.position.x, wing.mesh.position.z) - 2) {
      scene.remove(wing.mesh);
      detachedWings.splice(i, 1);
    }
  }
}

// Collective controls lift independently of horizontal speed. Releasing the
// controls levels the rotor disc, brakes translation and holds a hover.
function flyKestrel(dt) {
  const ac=activeAircraft, j=jetState, pos=j.pos;
  const key=code=>keysJet[code]?1:0;
  const lift=key('Space')-key('KeyC');
  const drive=key('KeyW')-key('KeyS');
  const steer=clamp(key('KeyD')-key('KeyA')+j.sx,-1,1);
  const lateral=key('KeyQ')-key('KeyE');
  const response=1-Math.exp(-dt*4);
  j.sx*=Math.exp(-dt*6);
  j.warning='';
  j.throttle=ac.rpm;
  if(j.ground && (lift<=0 || ac.rpm<.6)) {
    j.speed=j.verticalSpeed=0;
    if(lift>0)j.warning='ROTOR SPOOLING UP';
    return;
  }
  j.ground=false;
  j.verticalSpeed+=((lift>0?16:9)*lift-j.verticalSpeed)*response;
  j.speed+=clamp((drive>0?j.specs.maxSpeed:19)*drive-j.speed,-22*dt,18*dt);
  j.rollRate+=(steer-j.rollRate)*response;
  j.pitchRate+=(drive-j.pitchRate)*response;
  j.sink+=(lateral*12-j.sink)*response;
  _vForward.copy(Z_FORWARD).applyQuaternion(j.q);
  const yaw=Math.atan2(_vForward.x,_vForward.z)-j.rollRate*dt*1.24;
  j.q.setFromEuler(_e0.set(.19*j.pitchRate,yaw,.24*j.rollRate+.012*j.sink,'YXZ'));
  const s=Math.sin(yaw),c=Math.cos(yaw);
  const motion=_vBombMove.set(s*j.speed+c*j.sink,j.verticalSpeed,c*j.speed-s*j.sink).multiplyScalar(dt);
  const x=clamp(pos.x+motion.x,AIRSPACE.minX,AIRSPACE.maxX);
  const z=clamp(pos.z+motion.z,AIRSPACE.minZ,AIRSPACE.maxZ);
  const pad=8+motion.length();
  const solids=querySolidBoxes(pos.x-pad,pos.x+pad,pos.z-pad,pos.z+pad);
  const points=[-6,-3,-1,1,3].map(d=>new THREE.Vector3(s*d,0,c*d));
  const blades=[-6,-3,0,3,6].map(d=>new THREE.Vector3(c*d,1.9,-s*d));
  for(const b of solids) {
    if(b.solid===false || b.maxY<pos.y-1.4 || b.minY>pos.y+3)continue;
    if(aircraftImpact(points,pos,motion,b,1.08) || aircraftImpact(blades,pos,motion,b,.36)){
      if(motion.length()>dt*14)return crash('KESTREL COLLISION');
      j.speed=j.verticalSpeed=j.sink=0;
      j.warning='OBSTACLE';
      return;
    }
  }
  const ground=groundHeight(x,z,pos.y-j.specs.gearHeight);
  const y=Math.min(AIRSPACE.ceiling,pos.y+motion.y);
  j.agl=y-ground-j.specs.gearHeight;
  if(j.agl<=0 && j.verticalSpeed<=0) {
    if(terrainH(x,z)<PLAN.SEA || j.agl < -1.6 || Math.abs(j.speed)>18)return crash('KESTREL HARD LANDING');
    j.ground=true;
    j.speed=j.verticalSpeed=j.sink=j.agl=0;
    j.q.setFromAxisAngle(Y_UP,yaw);
  }
  pos.set(x,Math.max(y,ground+j.specs.gearHeight),z);
}

function jetUpdate(dt) {
  if(jetState.type==='kestrel')return flyKestrel(dt);
  if (typeof jetState !== 'undefined' && jetState.type === 'jet') syncJetSpeedCaps();
  const sp = jetState.specs;
  _vForward.copy(Z_FORWARD).applyQuaternion(jetState.q);
  _vLeft.copy(X_LEFT).applyQuaternion(jetState.q);
  _vUp.copy(Y_UP).applyQuaternion(jetState.q);
  const key = c => !guided && keysJet[c] ? 1 : 0;

  const keyPitch = (key('ArrowUp') - key('ArrowDown'));
  const rawPitch = guided ? 0 : clamp(keyPitch + jetState.sy, -1, 1);
  const rawRoll = guided ? 0 : clamp(key('KeyD') - key('KeyA') + jetState.sx, -1, 1);
  const rawYaw = key('KeyE') - key('KeyQ') + (key('ArrowRight') - key('ArrowLeft')) * 0.45;

  const ease = 1 - Math.exp(-dt * 9.5);
  jetState.pitchRate += (rawPitch - jetState.pitchRate) * ease;
  jetState.rollRate += (rawRoll - jetState.rollRate) * ease;
  jetState.yawRate += (clamp(rawYaw, -1, 1) - jetState.yawRate) * ease;

  jetState.sx *= Math.exp(-dt * 5.5);
  jetState.sy *= Math.exp(-dt * 5.5);

  const throttleTarget = key('KeyW') - key('KeyS');
  jetState.throttle = clamp(jetState.throttle + (throttleTarget > 0 ? 0.55 : throttleTarget < 0 ? -0.55 : 0) * dt, 0, 1);
  jetState.afterburner = !guided && (keysJet.ShiftLeft || keysJet.ShiftRight) && jetState.throttle > 0.65;

  const isJetHoverCapable = jetState.type === 'jet' && goldJetActive;
  const target = jetState.throttle * sp.maxSpeed + (jetState.afterburner ? sp.afterburnerSpeed - sp.maxSpeed : 0);
  const zeroG = jetState.type === 'jet' && !jetState.ground && isInSpace();
  const deceleration = zeroG ? (key('KeyS') ? 60 : 0) : jetState.ground ? (key('KeyS') && jetState.throttle < 0.02 ? 72 : 4) : (isJetHoverCapable && key('KeyS') ? 65 : 7);
  const climbDrag = zeroG || (isJetHoverCapable && jetState.throttle <= 0.01 && jetState.speed < 2) ? 0 : (_vForward.y * 9 * dt);
  const previousSpeed = jetState.speed;
  jetState.speed = clamp(jetState.speed + clamp(target - jetState.speed, -deceleration * dt, (jetState.afterburner ? sp.abAccelRate : sp.accelRate) * dt) - climbDrag, 0, sp.absMaxSpeed);
  if (previousSpeed < SOUND_SPEED && jetState.speed >= SOUND_SPEED) jetState.sonicKick = 1;
  if (isJetHoverCapable && jetState.throttle <= 0.01 && key('KeyS') && jetState.speed < 1.5) jetState.speed = 0;

  const authority = isJetHoverCapable ? Math.min(1, 0.8 + jetState.speed / 50) : Math.min(1, 0.55 + jetState.speed / 50);
  const px = jetState.pos.x, py = jetState.pos.y, pz = jetState.pos.z;
  const prevGroundY = py - sp.gearHeight;
  jetState.warning = '';

  if (!jetState.ground) {
    const roll = Math.atan2(_vLeft.y, _vUp.y);
    let pitch = jetState.pitchRate * sp.pitchAuthority * authority;
    let rollInput = jetState.rollRate * sp.rollAuthority * authority;
    let yaw = (jetState.yawRate * sp.yawAuthority + (zeroG ? 0 : _vLeft.y * 0.65)) * authority;

    if (!zeroG && Math.abs(jetState.rollRate) < 0.06) {
      rollInput -= clamp(roll, -1.4, 1.4) * 1.45 * (1 - 0.55 * Math.abs(jetState.pitchRate));
    }
    if (!zeroG && Math.abs(jetState.pitchRate) < 0.05 && _vForward.y < -0.12 && _vForward.y > -0.75) {
      pitch += clamp(-_vForward.y * 0.45, 0, 0.25);
    }

    if (zeroG || isJetHoverCapable || !sp.canStall) {
      jetState.sink = 0;
    } else if (sp.stallSpeed > 0 && jetState.speed < sp.stallSpeed) {
      const stallRatio = 1 - jetState.speed / sp.stallSpeed;
      pitch -= sp.stallPitchDrop * stallRatio;
      jetState.sink = Math.min(50, jetState.sink + sp.stallSinkRate * stallRatio * dt);
      jetState.warning = 'STALL — THROTTLE UP [W]';
    } else {
      jetState.sink *= Math.exp(-dt * 5);
    }

    const missing = activeAircraft.missingWings;
    if (missing.size) {
      pitch *= 0.65;
      yaw *= 0.65;
      rollInput *= 0.55;
      rollInput += (missing.has(1) ? -0.85 : 0) + (missing.has(-1) ? 0.85 : 0);
      jetState.sink = Math.max(jetState.sink, missing.size * 6);
      jetState.warning = 'WING DAMAGE - COUNTERSTEER';
    }
    // Ease the nose over near the top, only while it still points upward.
    if (!zeroG && jetState.pos.y > AIRSPACE.jetCeiling && _vForward.y > 0) pitch -= (jetState.pos.y - AIRSPACE.jetCeiling) * 0.004;

    _e0.set(-pitch * dt, -yaw * dt, rollInput * dt, 'XYZ');
    _q0.setFromEuler(_e0);
    jetState.q.multiply(_q0).normalize();

    if (!zeroG && (jetState.pos.x < AIRSPACE.minX || jetState.pos.x > AIRSPACE.maxX || jetState.pos.z < AIRSPACE.minZ || jetState.pos.z > AIRSPACE.maxZ)) {
      const tx = AIRSPACE.centerX - jetState.pos.x;
      const tz = AIRSPACE.centerZ - jetState.pos.z;
      const targetYaw = Math.atan2(tx, tz);
      _e0.set(0, targetYaw, 0, 'YXZ');
      _q0.setFromEuler(_e0);
      jetState.q.slerp(_q0, 1 - Math.exp(-dt * 1.8));
      jetState.warning = 'LEAVING AURA / JAPAN AIRSPACE — TURN BACK';
    }
  } else {
    const steer = clamp(jetState.rollRate + jetState.yawRate, -1, 1) * 1.15 * Math.min(1, jetState.speed / 12);
    const heading = Math.atan2(_vForward.x, _vForward.z) - steer * dt;
    const slopes = Math.atan((groundHeight(jetState.pos.x + _vForward.x * 5, jetState.pos.z + _vForward.z * 5) - groundHeight(jetState.pos.x - _vForward.x * 5, jetState.pos.z - _vForward.z * 5)) / 10);
    if (jetState.speed >= sp.rotateSpeed) {
      jetState.gp = clamp(jetState.gp + (jetState.pitchRate * 0.95 + (jetState.speed > sp.rotateSpeed + 25 ? 0.32 : 0)) * dt, 0, 0.5);
    } else {
      jetState.gp = Math.max(0, jetState.gp - dt);
    }
    _e0.set(-(slopes + jetState.gp), heading, 0, 'YXZ');
    _q0.setFromEuler(_e0);
    jetState.q.slerp(_q0, 1 - Math.exp(-dt * 9));
    if (jetState.gp > 0.06 && jetState.speed >= sp.rotateSpeed) {
      jetState.ground = false;
      jetState.sink = 0;
    }
  }

  _vForward.copy(Z_FORWARD).applyQuaternion(jetState.q);
  _vUp.copy(Y_UP).applyQuaternion(jetState.q);
  jetState.pos.addScaledVector(_vForward, jetState.speed * dt);
  if (!jetState.ground) jetState.pos.y = Math.min(zeroG ? Infinity : AIRSPACE.jetCeiling + 100, jetState.pos.y - jetState.sink * dt);
  if (zeroG && moonBarrier(jetState)) return;

  const gh = groundHeight(jetState.pos.x, jetState.pos.z, prevGroundY);
  jetState.agl = jetState.pos.y - sp.gearHeight - gh;
  jetState.verticalSpeed = _vForward.y * jetState.speed - jetState.sink;

  if (jetState.ground) {
    if (prevGroundY - gh > 1.2 && jetState.speed > 10) {
      jetState.ground = false;
      jetState.gp = 0;
      jetState.sink = 2;
    } else {
      const targetGroundY = gh + sp.gearHeight;
      jetState.pos.y += (targetGroundY - jetState.pos.y) * Math.min(1, dt * 18);
    }
  } else if (jetState.type === 'jet' && isWaterSurface(jetState.pos.x, jetState.pos.z)) {
    const level = getWaterHeightAt(jetState.pos.x, jetState.pos.z);
    const sea = Number.isFinite(level) ? level : 0.2;
    skimJet(dt, jetState.pos, jetState.q, jetState.speed, sea, scene, addWaterBurst);
    if (jetState.pos.y < sea - 1.2) return crash('CRASHED INTO THE OCEAN');
    if (jetState.pos.y < sea + 0.6) jetState.speed *= Math.exp(-dt * 0.12);
  } else if (jetState.agl <= 0 && (jetState.verticalSpeed <= 0.2 || jetState.agl < -2.2)) {
    const ahead = (groundHeight(jetState.pos.x + _vForward.x * 6, jetState.pos.z + _vForward.z * 6, gh) - gh) / 6;
    const overOcean = isWaterSurface(jetState.pos.x, jetState.pos.z);
    const violent = jetState.verticalSpeed < -60 || _vUp.y < -0.2 || (_vForward.y < -0.6 && jetState.speed > 60) || ahead > 1.2;
    if (!overOcean && !violent && _vUp.y > 0.35 && _vForward.y > -0.5) {
      jetState.ground = true;
      jetState.gp = 0;
      jetState.sink = 0;
      jetState.pos.y = gh + sp.gearHeight;
      pushFeed('TOUCHDOWN', 'border-l-emerald-400');
    } else if (!overOcean && !violent) {
      jetState.pos.y = gh + sp.gearHeight + 0.3;
      jetState.sink = 0;
      jetState.speed *= 0.85;
      _e0.setFromQuaternion(jetState.q, 'YXZ');
      jetState.q.setFromEuler(_e0.set(-0.08, _e0.y, 0, 'YXZ'));
    } else {
      return crash(overOcean ? 'CRASHED INTO THE OCEAN' : 'CRASHED', !overOcean && jetState.verticalSpeed < -45 && _vForward.y < -0.65);
    }
  }

  _vForward.copy(Z_FORWARD).applyQuaternion(jetState.q);
  _vLeft.copy(X_LEFT).applyQuaternion(jetState.q);
  const ac = activeAircraft;
  const previous = new THREE.Vector3(px, py, pz);
  const movement = jetState.pos.clone().sub(previous);
  const nose = [_vForward.clone().multiplyScalar(sp.halfLength)];
  const body = [-0.8, -0.4, 0, 0.4, 0.8].map(t => _vForward.clone().multiplyScalar(t * sp.halfLength));
  const fighter = ac.mesh.userData.fighter;
  const span = fighter ? 5.21 : sp.id === 'jet' ? 6.2 : 14.6;
  const wings = [-1, 1].map(side => ({ side, points: [] }));
  for (const wing of wings) {
    if (ac.missingWings.has(wing.side)) continue;
    for (let x = 1.6; x <= span; x += 0.65) {
      const sweep = (x - 1.6) / (span - 1.6);
      const edges = fighter ? [1.6 - sweep * 2.8, -3.48 + sweep * 0.2] : [3.8 - sweep * 7.6, -2.5 - sweep * 2];
      for (const z of edges) {
        wing.points.push(_vLeft.clone().multiplyScalar(wing.side * x).addScaledVector(_vForward, z));
      }
    }
  }
  for (const b of worldBoxes) {
    if ((b.type && b.type !== 'solid') || b.solid === false || b.tag === 'ocean_wall' || b.tag === 'moonbase' || b.maxY - b.minY < 2.2) continue;
    if (previous.x + span + sp.halfLength + movement.length() < b.minX || previous.x - span - sp.halfLength - movement.length() > b.maxX || previous.z + span + sp.halfLength + movement.length() < b.minZ || previous.z - span - sp.halfLength - movement.length() > b.maxZ) continue;
    const noseHit = aircraftImpact(nose, previous, movement, b, 0.55);
    const hullHit = aircraftImpact(body, previous, movement, b, sp.id === 'jet' ? 1.15 : 1.7);
    const wingHits = wings.filter(wing => aircraftImpact(wing.points, previous, movement, b, 0.55));
    if (!noseHit && !hullHit && !wingHits.length) continue;
    if (!noseHit && !hullHit && wingHits.length === 1) {
      detachWing(ac, wingHits[0].side);
      wingHits[0].points.length = 0;
      jetState.speed *= 0.82;
      continue;
    }
    if (jetState.speed < 24 && jetState.ground) {
      jetState.pos.copy(previous);
      jetState.speed *= 0.2;
      break;
    }
    return crash('COLLISION', !!noseHit && jetState.speed > 55 && Math.abs(noseHit.dot(_vForward)) > 0.65);
  }

  jetState.nukeCooldown = Math.max(0, jetState.nukeCooldown - dt);
  missileCooldown = Math.max(0, missileCooldown - dt);
  jetState.muzzle = Math.max(0, jetState.muzzle - dt);
  if (!guided && (keysJet.M0 || keysJet.Space) && !isUiBlocked()) fireCannon(dt);

  if (typeof jetState !== 'undefined' && jetState.type === 'jet' && !jetState.dead) {
    const _jCaps = getJetSpeedCaps();
    const _jLimit = jetState.afterburner ? _jCaps.afterburnerSpeed : _jCaps.maxSpeed;
    if (jetState.speed > _jLimit) jetState.speed = _jLimit;
  }
}

function buildHUD() {
  if (document.getElementById('jet-hud')) return;
  const hud = document.createElement('div');
  hud.id = 'jet-hud';
  hud.innerHTML = '<div id="jh-ret"></div><div id="jh-warn"></div>';
  document.body.appendChild(hud);
  const style = document.createElement('style');
  style.id = 'jet-hud-style';
  style.textContent = '#jet-hud{position:fixed;inset:0;display:none;pointer-events:none;z-index:24;font:700 13px Rajdhani,Inter,sans-serif;letter-spacing:.1em;color:#a7ffc8;text-shadow:0 0 6px rgba(80,255,150,.6)}#jh-ret{position:absolute;top:50%;left:50%;width:54px;height:54px;margin:-27px 0 0 -27px;border:2px solid #a7ffc8;border-radius:50%;opacity:.75}#jh-warn{position:absolute;top:70px;left:50%;transform:translateX(-50%);font-size:24px;color:#fca5a5}.jbar{width:150px;height:8px;background:rgba(255,255,255,.15);border-radius:4px;overflow:hidden;margin-top:4px}.jbar i{display:block;height:100%}';
  document.head.appendChild(style);

  hudEls.root = hud;
  hudEls.style = style;
  hudEls.warn = document.getElementById('jh-warn');
}

function jetCamera(dt) {
  const sp = jetState.specs;
  jetState.cameraQ.slerp(jetState.q, 1 - Math.exp(-dt * 7.5));
  const q = jetState.cameraMode ? jetState.q : jetState.cameraQ;
  _vCamUp.copy(Y_UP).applyQuaternion(q);
  _vCamFwd.copy(Z_FORWARD).applyQuaternion(jetState.q);

  if (jetState.cameraMode) {
    const [cx, cy, cz] = sp.id === 'jet' && jet.userData.fighter ? [0, 1.33, 3.03] : sp.cockpitOffset;
    _vCamPos.set(cx, cy, cz).applyQuaternion(jetState.q).add(jetState.pos);
  } else {
    _vCamOffset.copy(Z_FORWARD).applyQuaternion(q);
    _vCamPos.copy(jetState.pos)
      .addScaledVector(_vCamOffset, -(sp.camDist + jetState.speed * 0.035))
      .addScaledVector(_vCamUp, sp.camHeight);
  }
  const shake = jetState.afterburner ? 0.05 : 0;
  if (shake) {
    _vCamPos.x += (Math.random() - 0.5) * shake * 3;
    _vCamPos.y += (Math.random() - 0.5) * shake * 3;
  }
  _vCamPos.y = Math.max(_vCamPos.y, groundHeight(_vCamPos.x, _vCamPos.z) + 1.5);
  camera.up.copy(_vCamUp);
  camera.position.copy(_vCamPos);
  _vLookTarget.set(
    jetState.cameraMode ? _vCamPos.x + _vCamFwd.x * 50 : jetState.pos.x + _vCamFwd.x * 35,
    jetState.cameraMode ? _vCamPos.y + _vCamFwd.y * 50 : jetState.pos.y + _vCamFwd.y * 35,
    jetState.cameraMode ? _vCamPos.z + _vCamFwd.z * 50 : jetState.pos.z + _vCamFwd.z * 35
  );
  camera.lookAt(_vLookTarget);
  if (guided) {
    camera.up.copy(Y_UP);
    camera.position.copy(guided.pos).addScaledVector(guided.dir,-6);
    camera.position.y += 1.35;
    camera.lookAt(_vLookTarget.copy(guided.pos).addScaledVector(guided.dir,32));
  }
  const fovRef = jetState.type === 'jet' ? 315 : 210;
  jetState.sonicKick = Math.max(0, (jetState.sonicKick || 0) - dt * 2.5);
  const targetFov = Math.min(114, 70 + Math.min(1.16, jetState.speed / fovRef) * 27
    + (jetState.afterburner ? 7 : 0) + 7 * supersonicBlend(jetState) + 12 * jetState.sonicKick);
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 6);
  camera.near = jetState.cameraMode ? 0.2 : 0.4;
  camera.far = 1800;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

function jetHUD(elapsed) {
  if (hudEls.warn) {
    const wText = guided ? (guided.lock ? 'TARGET LOCKED' : 'GUIDED • AUTOPILOT') :
      missilePress !== null && performance.now() - missilePress >= HOLD_MS && !jetState.ground && jetState.type === 'jet'
        ? 'RELEASE M TO GUIDE' : jetState.warning || '';
    if (hudCache.warn !== wText) { hudEls.warn.textContent = wText; hudCache.warn = wText; }
    const wOp = wText && (guided || missilePress !== null || Math.sin(elapsed * 14) > -0.3) ? 1 : 0;
    if (hudCache.warnOp !== wOp) { hudEls.warn.style.opacity = wOp; hudCache.warnOp = wOp; }
  }

}

function syncAircraftVisuals(ac, elapsed) {
  if (!ac || !ac.mesh) return;
  const isFlown = jetState.flying && activeAircraft === ac;
  const pos = isFlown ? jetState.pos : ac.pos;
  const q = isFlown ? jetState.q : ac.q;
  const ground = isFlown ? jetState.ground : ac.ground;
  const agl = isFlown ? (jetState.agl ?? 99) : 0;
  const speed = isFlown ? jetState.speed : (ac.bailout ? ac.bailout.velocity.length() : 0);
  const throttle = isFlown ? jetState.throttle : 0;
  const ab = isFlown ? jetState.afterburner : false;
  const nukes = isFlown ? jetState.nukes : ac.nukes;

  for (const [side, parts] of Object.entries(ac.mesh.userData.wingParts || {})) {
    for (const part of parts) part.visible = !ac.missingWings.has(Number(side));
  }
  ac.mesh.position.copy(pos);
  ac.mesh.quaternion.copy(q);
  if(ac.id==='kestrel'){
    const delta=clamp(elapsed-(ac.lastSpin ?? elapsed),0,.1);
    ac.lastSpin=elapsed;
    ac.rpm+=(Number(isFlown || !!ac.bailout)-ac.rpm)*(1-Math.exp(-delta*3));
    ac.rotor.rotation.y+=delta*ac.rpm*28;
  }
  syncAircraftRapierBody(ac, pos, q, ac.dead <= 0 && ac.mesh.visible);
  const down = ground || (agl < 16 && speed < 95);
  const fighter = ac.mesh.userData.fighter;
  if (fighter) {
    fighter.update(elapsed, down, throttle, ab, isFlown ? jetState.rollRate : 0,
      isFlown ? jetState.yawRate : 0, isFlown ? jetState.pitchRate : 0);
    fighter.interior.visible = !(isFlown && jetState.cameraMode);
  } else if (ac.mesh.userData.gear) ac.mesh.userData.gear.visible = down;
  if (ac.mesh.userData.bomb) ac.mesh.userData.bomb.visible = nukes > 0;
  if (ac.mesh.userData.can) ac.mesh.userData.can.visible = !(isFlown && jetState.cameraMode);
  if (ac.mesh.userData.pilotGlass) {
    ac.mesh.userData.pilotGlass.visible = isFlown && !!jetState.cameraMode;
  }
  if (ac.mesh.userData.flapHinges) {
    const roll = isFlown ? jetState.rollRate : 0;
    const pitch = isFlown ? jetState.pitchRate : 0;
    const yaw = isFlown ? jetState.yawRate : 0;
    for (const { hinge, side } of ac.mesh.userData.flapHinges) {
      hinge.rotation.x = clamp(side * (roll * 0.48 + yaw * 0.12) + pitch * 0.16, -0.55, 0.55);
    }
  }
  if (ac.mesh.userData.cockpitInterior) {
    ac.mesh.userData.cockpitInterior.visible = isFlown && !!jetState.cameraMode;
  }
  const stickObj = ac.mesh.userData.cockpitStick;
  if (stickObj) {
    const pr = isFlown ? jetState.pitchRate : 0;
    const rr = isFlown ? jetState.rollRate : 0;
    stickObj.rotation.x = -0.10 - pr * 0.24;
    stickObj.rotation.z = rr * 0.26;
  }
  const thrObj = ac.mesh.userData.cockpitThrottle;
  if (thrObj) {
    thrObj.position.z = thrObj.userData.baseZ + throttle * 0.16;
  }
  const yokeObj = ac.mesh.userData.cockpitYoke;
  if (yokeObj) {
    const pr = isFlown ? jetState.pitchRate : 0;
    const rr = isFlown ? jetState.rollRate : 0;
    yokeObj.rotation.z = rr * 0.45;
    yokeObj.position.z = yokeObj.userData.baseZ - pr * 0.06;
  }
  const fans = ac.mesh.userData.fans;
  if (fans && fans.length) {
    const prevT = ac.mesh.userData.lastFanT ?? elapsed;
    const fdt = Math.max(0, Math.min(0.1, elapsed - prevT));
    ac.mesh.userData.lastFanT = elapsed;
    const spinRate = isFlown ? (6 + throttle * 26 + (ab ? 10 : 0)) : 2.2;
    for (let i = 0; i < fans.length; i++) {
      fans[i].rotation.z += fdt * spinRate;
    }
  }

  const flameActive = isFlown || throttle > 0.01;
  updateAircraftFlame(ac, throttle, ab, flameActive, elapsed);
  for (const m of ac.mesh.userData.muzzle) m.visible = isFlown && jetState.muzzle > 0;
}

function jetVisuals(elapsed) {
  for (const ac of aircraftFleet) {
    if (ac.id === 'jet' && !jetState.flying && hooks.mpJetRenderRemote()) continue;
    syncAircraftVisuals(ac, elapsed);
  }
}

export function getAircraftInteractionHint(pin) {
  if (jetPassenger || jetState.flying) return '';
  if (byLocker()) {
    pin?.at({x:player.x<0?-4.6:4.6,y:7000,z:45.4}, 1.5);
    return wearingSuit() ? '[F] STOW EVA SUIT' : '[F] EQUIP EVA SUIT';
  }
  const lift=nearbyLift();
  if(lift){pin?.at(lift,1);return '[F] LIFT TO '+lift.label;}
  const nearest = findNearestBoardableAircraft();
  if (nearest) pin?.at(nearest.pos, 1);
  if (nearest && onMoon()) return '[F] LAUNCH TO EARTH';
  if (nearest) return nearest.id==='kestrel'?'[F] FLY KESTREL':'[F] DRIVE';
  return '';
}

export function applyJetLookDelta(dx, dy) {
  if (moonBusy() || !jetState.flying || isUiBlocked()) return;
  jetState.sx = clamp(jetState.sx + dx * 0.0018, -1, 1);
  jetState.sy = clamp(jetState.sy + dy * 0.0018 * (jetState.inverted ? -1 : 1), -1, 1);
}

export function initAircraft() {
  if (initialized) return jetState;
  initialized = true;
  buildBunker();
  buildJet();
  buildBoeing();
  ensureGoldFlashPool();
  initJetSmoke();
  ensureNukePool();
  getExplosionTex();
  ensureMissileAssets();

  const strikeJetRecord = createAircraftRecord(AIRCRAFT_SPECS.jet, jet, { x: AIRFIELD.spawnX, z: AIRFIELD.rz, yaw: Math.PI / 2 });
  const boeingRecord = createAircraftRecord(AIRCRAFT_SPECS.boeing, boeing, { x: LAX_AIRPORT.x, z: LAX_AIRPORT.z, yaw: LAX_AIRPORT.yaw });
  const heli=new THREE.Group();
  const rotor=frontierModel('Rotor');
  heli.add(frontierModel('Kestrel'),rotor);
  heli.userData.muzzle=[];
  scene.add(heli);
  const kestrel=createAircraftRecord(AIRCRAFT_SPECS.kestrel,heli,{...PAD,yaw:Math.PI/2});
  Object.assign(kestrel,{rotor,rpm:0});
  aircraftFleet.push(strikeJetRecord, boeingRecord, kestrel);
  loadRecordToJetState(strikeJetRecord);

  buildHUD();
  resetAircraft(strikeJetRecord);
  resetAircraft(boeingRecord);
  jetVisuals(0);

  previousAhHint = aura.ahHint;
  aura.ahHint = pin => getAircraftInteractionHint(pin) || (previousAhHint ? previousAhHint(pin) : '');
  hooks.drawAircraftMapOverlay = drawAircraftMapOverlay;
  hooks.setAircraftScreen = setAircraftScreen;
  hooks.releaseAircraftForRespawn = () => {
    if (onMoon()) {
      resetMoonBase();
      if (jetState.flying) endJetFlight();
      resetAircraft(strikeJetRecord);
    }
    if (jetPassenger) leaveJet();
    if (jetState.flying) leaveJet();
    clearParachute();
    ejectFreefall = null;
    jetState.crashCamTimer = 0;
  };

  bindWindowEvent('keydown', event => {
    if (gameState.screen !== 'playing' || gameState.introActive) return;
    if (isUiBlocked()) return;
    if (moonBusy() && event.code !== 'Escape') {
      event.stopImmediatePropagation();
      event.preventDefault();
      return;
    }
    keysJet[event.code] = true;
    if (event.code === 'KeyF') {
      if (!event.repeat && useLunarSuit()) {
        event.stopImmediatePropagation();
        event.preventDefault();
        return;
      }
      if (jetState.flying || jetPassenger) { event.stopImmediatePropagation(); event.preventDefault(); if (!event.repeat) leaveJet(); }
      else if (nearbyLift()) { event.stopImmediatePropagation(); event.preventDefault(); if(!event.repeat)rideLift(nearbyLift()); }
      else if (nearJet()) { event.stopImmediatePropagation(); if (!event.repeat) boardJet(); }
      return;
    }
    if (jetPassenger) {
      if (event.code !== 'Tab' && event.code !== 'Escape') {
        event.stopImmediatePropagation();
        event.preventDefault();
      }
      return;
    }
    if (event.code === 'KeyJ' && !onMoon() && !jetState.flying && !gameState.inCar && !meteorDrop.active && !event.repeat) {
      event.stopImmediatePropagation(); event.preventDefault(); warpToAirBunker(); return;
    }
    if (!jetState.flying) return;
    else if (event.code === 'KeyY' && !event.repeat) {
      jetState.inverted = !jetState.inverted;
      pushFeed(jetState.inverted ? 'MOUSE PITCH: MOUSE UP = UP' : 'MOUSE PITCH: MOUSE DOWN = UP', 'border-l-sky-400');
    }
    else if (event.code === 'KeyP' && !event.repeat && jetState.type === 'jet') {
      event.stopImmediatePropagation();
      event.preventDefault();
      const now = performance.now();
      if (now - goldJetLastPressMs <= GOLD_JET_WINDOW_MS) {
        goldJetPressCount++;
      } else {
        goldJetPressCount = 1;
      }
      goldJetLastPressMs = now;
      if (goldJetPressCount >= GOLD_JET_PRESSES) {
        goldJetPressCount = 0;
        goldJetLastPressMs = 0;
        setJetGold(!goldJetActive, true);
      }
    }
    if (['KeyE', 'KeyQ', 'KeyB', 'KeyN', 'KeyV', 'KeyC', 'KeyU', 'KeyI', 'KeyK', 'KeyM', 'KeyG', 'KeyJ', 'Space', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].includes(event.code)) {
      event.stopImmediatePropagation(); event.preventDefault();
      if (event.repeat) return;
      if (event.code === 'KeyN') dropNuke();
      else if (event.code === 'KeyM' && !guided) missilePress = performance.now();
      else if (event.code === 'KeyV') jetState.cameraMode ^= 1;
    }
  }, true);
  bindWindowEvent('keyup', event => {
    keysJet[event.code] = false;
    if (event.code !== 'KeyM' || missilePress === null) return;
    const held = performance.now() - missilePress;
    missilePress = null;
    if (jetState.flying && gameState.screen === 'playing' && !isUiBlocked() && !moonBusy()) {
      fireMissile(held >= HOLD_MS && jetState.type === 'jet' && !jetState.ground);
    }
  }, true);
  bindWindowEvent('blur', () => { clearJetKeys(); });
  bindWindowEvent('mousedown', event => {
    if (jetPassenger && gameState.screen === 'playing' && !isUiBlocked()) {
      event.stopImmediatePropagation();
      event.preventDefault();
      return;
    }
    if (!jetState.flying || gameState.screen !== 'playing' || isUiBlocked()) return;
    event.stopImmediatePropagation();
    if (event.button === 0) { keysJet.M0 = true; if (canvas && canvas.requestPointerLock) try { canvas.requestPointerLock(); } catch (_) {} }
    if (event.button === 2) event.preventDefault();
  }, true);
  bindWindowEvent('mouseup', event => { if (event.button === 0) keysJet.M0 = false; }, true);
  bindWindowEvent('mousemove', event => {
    if (jetPassenger && gameState.screen === 'playing' && !isUiBlocked()) {
      event.stopImmediatePropagation();
      return;
    }
    if (!jetState.flying || gameState.screen !== 'playing' || isUiBlocked()) return;
    event.stopImmediatePropagation();
    if (moonBusy()) return;
    if (document.pointerLockElement === canvas) {
      jetState.sx = clamp(jetState.sx + (event.movementX || 0) * 0.0018, -1, 1);
      jetState.sy = clamp(jetState.sy + (event.movementY || 0) * 0.0018 * (jetState.inverted ? -1 : 1), -1, 1);
    }
  }, true);
  bindWindowEvent('wheel', event => {
    if (!jetState.flying || gameState.screen !== 'playing' || isUiBlocked()) return;
    event.stopImmediatePropagation();
    jetState.throttle = clamp(jetState.throttle - Math.sign(event.deltaY) * 0.1, 0, 1);
  }, { capture: true, passive: true });

  Object.assign(hooks, {
    mpJetDigest: jetDigest,
    mpJetPassengerState: getPassengerJetState,
    mpJetLeavePassenger: () => { if (jetPassenger) leaveJet(); },
    mpJetApplyRemote: applyRemoteJet,
    mpJetCrash: ({x,y,z}) => {
      const ac = aircraftFleet[0];
      if (!ac || (jetState.flying && jetState.type === 'jet')) return;
      if (ac.dead <= 0) crashExplosion(new THREE.Vector3(x,y,z), false);
      ac.bailout = ac.remoteVelocity = null;
      ac.dead = 6;
      ac.mesh.visible = false;
      removeAircraftRapierBody(ac);
    },
    mpSpawnBomb: spawnNetBomb,
  });
  return jetState;
}

function updateCrashCamera(dt, elapsed, stepPlayer) {
  jetState.crashCamTimer -= dt;
  if (stepPlayer) enhancePerFrame(dt, elapsed);
  fpRoot.visible = false;
  const shake = Math.max(0, jetState.crashCamTimer / 2.2) * 1.4;
  _vCrashOffset.set(
    24 + (Math.random() - 0.5) * shake,
    16 + (Math.random() - 0.5) * shake,
    26 + (Math.random() - 0.5) * shake
  );
  _vCamPos.copy(jetState.crashPos).add(_vCrashOffset);
  _vCamPos.y = Math.max(_vCamPos.y, groundHeight(_vCamPos.x, _vCamPos.z) + 4);
  camera.up.set(0, 1, 0);
  camera.position.copy(_vCamPos);
  camera.lookAt(jetState.crashPos.x, jetState.crashPos.y + 2, jetState.crashPos.z);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

export function updateAircraft(dt, elapsed, { stepPlayer = true } = {}) {
  if (!initialized) initAircraft();
  updateSites(camera.position,elapsed);
  dt = clamp(dt || 0, 0, 0.1);


  const boeingAc = aircraftFleet[1];
  if (boeingAc && !boeingAc.spawnVerified && worldBoxes.length > 0 && !(jetState.flying && activeAircraft === boeingAc)) {
    resetAircraft(boeingAc);
  }

  updateBombs(dt);
  updateMissiles(dt);
  if (guided && !missiles.includes(guided)) {
    guided = null;
    jetState.sx = jetState.sy = 0;
    jetState.cameraQ.copy(jetState.q);
  }
  if(updateTreeDamage(dt)) invalidateShadows();
  updateNukeEffects(dt);
  updateGoldFlash(dt);
  updateJetSmoke(dt, jetState.flying && jetState.type === 'jet');
  for (const beacon of beaconMeshes) beacon.visible = Math.sin(elapsed * 6) > 0;

  updateDetachedWings(dt);
  updateAbandonedAircraft(dt);
  updateEjection(dt);

  if (chuteActive) {
    if (chute) {
      chute.visible = true;
      chute.position.set(player.x, player.y, player.z);
    }
    player.vy = Math.max(player.vy, -5.5);
    player.peakAirY = player.y;
    const gh = Math.max(
      groundHeight(player.x, player.z, player.y),
      computeSupportFloor(player.x, player.z, player.y + 0.6, 0.42)
    );
    if (player.grounded || player.y <= gh + 0.4) {
      clearParachute();
      player.vy = 0;
      player.grounded = true;
      player.y = Math.max(player.y, gh);
    }
  }

  for (const ac of aircraftFleet) {
    if (ac.dead > 0) {
      ac.dead -= dt;
      if (activeAircraft === ac) jetState.dead = ac.dead;
      if (ac.dead <= 0) {
        resetAircraft(ac);
        if (ac.id === 'boeing') {
          pushFeed('A NEW BOEING AIRLINER ARRIVED AT LAX', 'border-l-sky-400');
        } else if(ac.id==='kestrel') {
          pushFeed('KESTREL READY ON THE HELIPAD','border-l-sky-400');
        } else {
          pushFeed('A NEW STRIKE JET WAS WHEELED OUT AT THE REDROCK AIR BASE', 'border-l-sky-400');
        }
      }
    }
  }
  if (!jetState.tipShown && elapsed > 8) {
    jetState.tipShown = true;
    pushFeed('NEW: PRESS [J] TO WARP TO THE REDROCK AIR BASE (OR FLY THE BOEING AT LAX)', 'border-l-sky-400');
  }

  if (jetPassenger) {
    const flight = hooks.mpJetRemoteState();
    if (!flight?.flying || flight.dead) {
      leaveJet();
      if (stepPlayer) stepSimulation(dt, elapsed);
      jetVisuals(elapsed);
      return false;
    }
    followPassengerJet(flight);
    jetVisuals(elapsed);
    if (stepPlayer && !meteorDrop.active) enhancePerFrame(dt, elapsed, true);
    return true;
  }
  if (!jetState.flying && jetState.crashCamTimer > 0) {
    updateCrashCamera(dt, elapsed, stepPlayer);
    return true;
  }
  const lunar = lunarFlight(dt);
  if (hudEls.root && lunar && jetState.flying) {
    hudEls.root.style.display = moonBusy() ? 'none' : 'block';
  }
  if (!jetState.flying) {
    if (stepPlayer) stepSimulation(dt, elapsed);
    jetVisuals(elapsed);
    if (stepPlayer && !meteorDrop.active) enhancePerFrame(dt, elapsed);
    const ws = getCurrentShake();
    if (ws > 0.001 && camera) {
      camera.position.x += (Math.random() - 0.5) * ws * 2.2;
      camera.position.y += (Math.random() - 0.5) * ws * 2.2;
      camera.position.z += (Math.random() - 0.5) * ws * 2.2;
      camera.rotation.z += (Math.random() - 0.5) * ws * 0.06;
      camera.updateMatrixWorld();
    }
    return false;
  }

  if (isUiBlocked()) clearJetKeys();
  if (guided && !lunar) autopilot();
  if (!lunar) jetUpdate(dt);

  if (!jetState.flying) {
    if (jetState.crashCamTimer > 0) {
      updateCrashCamera(dt, elapsed, stepPlayer);
      return true;
    }
    if (stepPlayer) stepSimulation(dt, elapsed);
    jetVisuals(elapsed);
    return false;
  }

  saveActiveToRecord();
  player.x = jetState.pos.x;
  player.y = jetState.pos.y;
  player.z = jetState.pos.z;
  player.vy = 0;
  player.pvx = 0;
  player.pvz = 0;
  player.grounded = true;
  player.peakAirY = player.y;
  player.mantle.active = false;
  inputState.isPrimaryFireHeld = false;
  _vForward.copy(Z_FORWARD).applyQuaternion(jetState.q);
  player.yaw = Math.atan2(-_vForward.x, -_vForward.z);
  player.pitch = 0;
  fpRoot.visible = false;

  jetVisuals(elapsed);
  jetCamera(dt);
  jetHUD(elapsed);
  engineAudio(true);

  if (jetState.type === 'jet') {
    netSyncTimer += dt;
    if (netSyncTimer >= 0.04) {
      netSyncTimer = 0;
      hooks.mpWorldEvent({
        t: 'jet_xform', x: jetState.pos.x, y: jetState.pos.y, z: jetState.pos.z,
        qx: jetState.q.x, qy: jetState.q.y, qz: jetState.q.z, qw: jetState.q.w,
        roll: jetState.rollRate, yaw: jetState.yawRate, pitch: jetState.pitchRate, agl: jetState.agl,
        speed: jetState.speed, throttle: jetState.throttle, ground: jetState.ground, dead: jetState.dead > 0, nukes: jetState.nukes, ab: jetState.afterburner, gold: goldJetActive
      });
    }
  }
  if (stepPlayer) enhancePerFrame(dt, elapsed, true);
  return true;
}

export function applyRemoteJet(d) {
  const strikeAc = aircraftFleet[0];
  if (!initialized || (jetState.flying && jetState.type === 'jet') || !strikeAc) return false;
  if (!d) {
    if (strikeAc.dead <= 0 && !strikeAc.ground && strikeAc.remoteVelocity && !strikeAc.bailout) {
      strikeAc.bailout = { velocity: strikeAc.remoteVelocity.clone(), remote: true };
    }
    strikeAc.remoteVelocity = null;
    if (strikeAc.dead <= 0) {
      jet.visible = true;
      jet.position.copy(strikeAc.pos);
      jet.quaternion.copy(strikeAc.q);
    }
    return false;
  }
  if (d.dead) {
    jet.visible = false;
    strikeAc.dead = Math.max(strikeAc.dead, 1);
    removeAircraftRapierBody(strikeAc);
    return true;
  }
  strikeAc.dead = 0;
  strikeAc.bailout = null;
  strikeAc.pos.set(d.x, d.y, d.z);
  strikeAc.q.set(d.qx, d.qy, d.qz, d.qw);
  strikeAc.remoteVelocity = new THREE.Vector3(0, 0, 1).applyQuaternion(strikeAc.q).multiplyScalar(d.speed || 0);
  strikeAc.ground = !!d.ground;
  strikeAc.nukes = d.nukes ?? strikeAc.nukes;
  jet.visible = true;
  jet.position.copy(strikeAc.pos);
  jet.quaternion.copy(strikeAc.q);
  syncAircraftRapierBody(strikeAc, strikeAc.pos, strikeAc.q, true);
  const down = d.ground || ((d.agl == null ? d.y < 60 : d.agl < 16) && d.speed < 95);
  const fighter = jet.userData.fighter;
  if (fighter) {
    fighter.update(performance.now() * 0.001, down, d.throttle || 0, d.ab, d.roll, d.yaw, d.pitch);
    fighter.interior.visible = true;
    jet.userData.cockpitInterior.visible = false;
  } else jet.userData.gear.visible = down;
  jet.userData.bomb.visible = (d.nukes ?? 0) > 0;
  if (jet.userData.can) jet.userData.can.visible = true;
  if (jet.userData.pilotGlass) jet.userData.pilotGlass.visible = false;
  if (typeof d.gold === 'boolean' && d.gold !== goldJetActive) setJetGold(d.gold, false);
  updateAircraftFlame(strikeAc, d.throttle || 0, !!d.ab, true, performance.now() * 0.001);
  for (const m of jet.userData.muzzle) m.visible = false;
  return true;
}

export function jetDigest() {
  const strikeAc = aircraftFleet[0];
  const isJetActive = jetState.flying && jetState.type === 'jet';
  const pos = isJetActive ? jetState.pos : (strikeAc ? strikeAc.pos : jetState.pos);
  const q = isJetActive ? jetState.q : (strikeAc ? strikeAc.q : jetState.q);
  const dead = isJetActive ? jetState.dead > 0 : (strikeAc ? strikeAc.dead > 0 : false);
  return { owner: hooks.mpLocalId(), flying: isJetActive, dead,
    x: pos.x, y: pos.y, z: pos.z,
    qx: q.x, qy: q.y, qz: q.z, qw: q.w,
    roll: isJetActive ? jetState.rollRate : 0, yaw: isJetActive ? jetState.yawRate : 0,
    pitch: isJetActive ? jetState.pitchRate : 0, agl: isJetActive ? jetState.agl : 0,
    speed: isJetActive ? jetState.speed : 0,
    throttle: isJetActive ? jetState.throttle : 0,
    ground: isJetActive ? jetState.ground : (strikeAc ? strikeAc.ground : true),
    nukes: isJetActive ? jetState.nukes : (strikeAc ? strikeAc.nukes : 4),
    ab: isJetActive ? jetState.afterburner : false, gold: isJetActive ? goldJetActive : false };
}

export function drawAircraftMapOverlay(canvas, centerOnPlayer) {
  if (!canvas) return;
  if (player.y < -1.2) return;
  const ctx = canvas.getContext('2d'), fm = centerOnPlayer ? null : PLAN.fullMapTransform(canvas.width, canvas.height), scale = centerOnPlayer ? 0.65 : fm.scale, rx = centerOnPlayer ? player.x : fm.refX, rz = centerOnPlayer ? player.z : fm.refZ, X = w => canvas.width / 2 + (w - rx) * scale, Y = w => canvas.height / 2 + (w - rz) * scale;
  ctx.save();

  ctx.fillStyle = 'rgba(55,60,68,.9)';
  ctx.fillRect(X(AIRFIELD.rx0), Y(AIRFIELD.rz - 12), (AIRFIELD.rx1 - AIRFIELD.rx0) * scale, 24 * scale);
  ctx.fillStyle = '#64748b';
  ctx.fillRect(X(AIRFIELD.hangerX0), Y(AIRFIELD.hangerZ0), (AIRFIELD.hangerX1 - AIRFIELD.hangerX0) * scale, (AIRFIELD.hangerZ1 - AIRFIELD.hangerZ0) * scale);
  ctx.fillStyle = '#fcd34d';
  ctx.font = 'bold 10px sans-serif';
  ctx.fillText('REDROCK AIR BASE', X(AIRFIELD.hangerX0), Y(AIRFIELD.hangerZ0 - 6));

  ctx.fillStyle = '#38bdf8';
  ctx.fillText('LAX', X(365), Y(448 + LOS_AURA_DZ));

  for (const ac of aircraftFleet) {
    if (ac.dead > 0) continue;
    const isFlown = jetState.flying && activeAircraft === ac;
    const pos = isFlown ? jetState.pos : ac.pos;
    const q = isFlown ? jetState.q : ac.q;
    ctx.fillStyle = ac.id === 'boeing' ? '#38bdf8' : '#a7ffc8';
    if (isFlown) {
      _vMapFwd.copy(Z_FORWARD).applyQuaternion(q);
      ctx.save();
      ctx.translate(X(pos.x), Y(pos.z));
      ctx.rotate(Math.atan2(_vMapFwd.z, _vMapFwd.x));
      ctx.beginPath();
      ctx.moveTo(ac.id === 'boeing' ? 10 : 8, 0);
      ctx.lineTo(-5, ac.id === 'boeing' ? 5.5 : 4.5);
      ctx.lineTo(-5, ac.id === 'boeing' ? -5.5 : -4.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else {
      ctx.beginPath();
      ctx.arc(X(pos.x), Y(pos.z), ac.id === 'boeing' ? 4 : 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

export function setAircraftScreen(screen) {
  if (screen === 'start') {
    resetMoonBase();
    if (jetState.flying) endJetFlight();
    clearTransientEntities();
    clearParachute();
    jetState.crashCamTimer = 0;
    for (const ac of aircraftFleet) resetAircraft(ac);
  }
  const hud = hudEls.root || document.getElementById('jet-hud');
  if (hud) hud.style.display = jetState.flying && screen === 'playing' ? 'block' : 'none';
  if (screen !== 'playing') stopEngineAudio();
}

function disposeObjectTree(root) {
  if (!root) return;
  const geos = new Set();
  const mats = new Set();
  root.traverse(obj => {
    if (obj.geometry && !obj.geometry.userData.shared) geos.add(obj.geometry);
    if (obj.isInstancedMesh) obj.dispose();
    if (obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) {
        if (m && !m.userData.shared) mats.add(m);
      }
    }
  });
  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
  if (root.parent) root.parent.remove(root);
}

export function disposeAircraft() {
  for (const m of remoteMissiles.values()) m.mesh.removeFromParent();
  remoteMissiles.clear();
  if (jetState.flying) endJetFlight();
  stopEngineAudio();
  clearTransientEntities();
  for (const wing of detachedWings) scene.remove(wing.mesh);
  detachedWings.length = 0;

  for (const { type, handler, options } of windowListeners) {
    window.removeEventListener(type, handler, options);
  }
  windowListeners.length = 0;

  for (const ac of aircraftFleet) removeAircraftRapierBody(ac);
  clearSites();
  disposeObjectTree(bunker);
  for (const texture of jet?.userData.fighterTextures ?? []) texture?.dispose();
  disposeObjectTree(jet);
  disposeObjectTree(boeing);
  disposeObjectTree(aircraftFleet.find(a=>a.id==='kestrel')?.mesh);
  updateSites=null;
  disposeObjectTree(chute);
  bunker = null;
  jet = null;
  boeing = null;
  chute = null;
  chuteActive = false;

  for (const tr of tracerPool) {
    if (tr.line.parent) tr.line.parent.remove(tr.line);
    tr.geo.dispose();
  }
  tracerPool.length = 0;
  tracerCursor = 0;
  if (tracerMat) { tracerMat.dispose(); tracerMat = null; }

  if (explosionTex) { explosionTex.dispose(); explosionTex = null; }
  explosionAspect = 1;
  if (sharedDebrisGeo) { sharedDebrisGeo.dispose(); sharedDebrisGeo = null; }
  if (sharedFlameGeo) { sharedFlameGeo.dispose(); sharedFlameGeo = null; }
  if (sharedBombBodyGeo) { sharedBombBodyGeo.dispose(); sharedBombBodyGeo = null; }
  if (sharedBombConeGeo) { sharedBombConeGeo.dispose(); sharedBombConeGeo = null; }
  if (sharedBombMat) { sharedBombMat.dispose(); sharedBombMat = null; }
  if (debrisMats) { debrisMats.forEach(m => m.dispose()); debrisMats = null; }

  flameTextures.forEach(t => t.dispose());
  flameTextures = [];
  flameTexturesBlue.forEach(t => t.dispose());
  flameTexturesBlue = [];
  hideNukeEffects();
  for (const w of nukeWavePool) {
    if (w.dome.parent) w.dome.parent.remove(w.dome);
    if (w.ring.parent) w.ring.parent.remove(w.ring);
    w.domeGeo.dispose();
    w.domeMat.dispose();
    w.ringGeo.dispose();
    w.ringMat.dispose();
  }
  nukeWavePool.length = 0;
  nukeWaveCursor = 0;
  if (nukeFlashEl && nukeFlashEl.parentNode) nukeFlashEl.parentNode.removeChild(nukeFlashEl);
  nukeFlashEl = null;
  if (sharedMissileBodyGeo) { sharedMissileBodyGeo.dispose(); sharedMissileBodyGeo = null; }
  if (sharedMissileConeGeo) { sharedMissileConeGeo.dispose(); sharedMissileConeGeo = null; }
  if (sharedMissileExhaustGeo) { sharedMissileExhaustGeo.dispose(); sharedMissileExhaustGeo = null; }
  if (sharedMissileBodyMat) { sharedMissileBodyMat.dispose(); sharedMissileBodyMat = null; }
  if (sharedMissileConeMat) { sharedMissileConeMat.dispose(); sharedMissileConeMat = null; }
  if (sharedMissileExhaustMat) { sharedMissileExhaustMat.dispose(); sharedMissileExhaustMat = null; }
  if (goldFlash) {
    hideGoldFlash();
    if (goldFlash.sphere.parent) goldFlash.sphere.parent.remove(goldFlash.sphere);
    if (goldFlash.ring.parent) goldFlash.ring.parent.remove(goldFlash.ring);
    if (goldFlash.flashEl && goldFlash.flashEl.parentNode) goldFlash.flashEl.parentNode.removeChild(goldFlash.flashEl);
    goldFlash.sphereGeo.dispose();
    goldFlash.sphereMat.dispose();
    goldFlash.ringGeo.dispose();
    goldFlash.ringMat.dispose();
    goldFlash = null;
  }
  if (smokeMesh) {
    if (smokeMesh.parent) smokeMesh.parent.remove(smokeMesh);
    smokeMesh.geometry.dispose();
    smokeMesh.material.dispose();
    smokeMesh = null;
    smokeActiveCount = 0;
  }
  if (goldEnvMap) { goldEnvMap.dispose(); goldEnvMap = null; }
  disposeGoldWarpEffects();
  if (solidWhiteTex) { solidWhiteTex.dispose(); solidWhiteTex = null; }
  for (const tex of procTextures) { if (tex && tex.dispose) tex.dispose(); }
  procTextures.length = 0;
  goldJetActive = false;
  syncJetSpeedCaps();
  goldJetPressCount = 0;
  goldJetLastPressMs = 0;
  lastFlameSwap = -1;

  if (metalScratchTex) { metalScratchTex.dispose(); metalScratchTex = null; }

  if (hudEls.root) hudEls.root.remove();
  if (hudEls.style) hudEls.style.remove();
  for (const k in hudEls) delete hudEls[k];

  if (previousAhHint !== null) {
    aura.ahHint = previousAhHint;
    previousAhHint = null;
  }

  aircraftFleet.length = 0;
  beaconMeshes.length = 0;
  activeAircraft = null;
  initialized = false;
}

export const aircraftAPI = Object.freeze({ initAircraft, updateAircraft, boardJet, leaveJet, endJetFlight, warpToAirBunker, dropNuke, fireMissile, damageJet, isJetFlying, isNearJet, getJetState, getAircraftInteractionHint, drawAircraftMapOverlay, setAircraftScreen, applyJetLookDelta, disposeAircraft });
