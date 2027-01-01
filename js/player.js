import { TIGER_SPRINT_SPEED } from './state.js';
import { swingFrame, renderGorilla } from './gorilla.js';
import { templeFrame, renderTiger, resetTemple } from './worldSystems/sunTemple.js';
import { applyGroundShake } from './blastEffects.js';
import { interceptorPrompt } from './worldSystems/interceptor.js';
import { pawnPickupPrompt, pawnTalkPrompt, isCarryingPawnItem } from './pawn.js';
import { updateKingpin, kingpinTalkPrompt } from './worldSystems/kingpin.js';
import { trailerPrompt } from './worldSystems/cargo.js';
import { startAmbulance, removeAmbulance, ambulancePatientView, ambulanceArrive, ambulanceDoors, poseDoctors, departAmbulance, dropX, dropZ } from './ambulanceRespawn.js';
import { mirrorNeedsPlayerPose } from './bathroomMirrors.js';
// BAT_CHARGE_SWING_V1
import { meleeSamples, traceMelee } from './meleeCollision.js';
import { poseCarHands, hasCarCabin } from './carHands.js';
import { poseJetHands, poseBikeHands, poseBikeRider } from './bikeRider.js';
import * as THREE from 'three';
import { hitWindow } from './glass.js';
import { getNearestDoor, doorPromptText } from './doors.js';
import PLAN, { STARTER_HOME, LOS_AURA_DZ } from './worldPlan.js';
import { insideRoom, sewerOK } from './state.js';
import { levelData } from './levelData.js';
import { onFreeway, AO, MAX_HOTDOG_AMMO, SFY, WORLD_BOUNDS, aura, aviationBeacons, biomeAt, climb, collidesHorizontally, computeSupportFloor, driveableRamps, enterableZones, flashEdge, gameState, hazardBarrels, hooks, inputState, isInWater, keys, lampPosts, manholeCovers, manholeOpen, manholes, meteorDrop, npcs, particleBursts, player, pushFeed, resolvePlayerOverlap, sausageRefillZones, sewerLights, skyscrapers, smashableCrates, surfaceGrip, terrainH, under, worldBoxes, worldPickups } from './state.js';
import { AT, camera, hemiLight, meteorCore, meteorGroup, meteorReticle, scene, skyGroup, sunLight, uLight, worldRoot } from './engine.js';
import { applyModelPreset, loadTexture } from './assets.js';
import { placeProp } from './propPlacement.js';
import { sfx } from './audio.js';
import { poseTreatment, resetTreatmentPose } from './medkitPose.js';
import { stepTreatment, nearbyStock, nearbyFridge, LEFT_ITEMS, RIGHT_WEAPONS, collectPickup, buildLeftItemMesh, buildRightWeaponMesh, destroyCrate, destroyBarrel, detonateBarrel, fireBallisticWiener, fireRocket, freeGeo, spawnParticles, spawnWorldPickup, updateBurstEffects, tryCollectStoreStock, updateProjectileWieners } from './items.js';
import { GEAR_CAPS_MPH, collidesWithVehicle, exitCurrentCar, getNearestVehicle, stepVehicleDriving, suspFrame, meleeVehicleBoxes, damageVehicle, vehicles } from './vehicles.js';
import { forceChunkUpdateAt } from './physics.js';
import { knockOverLamppost, updateBiomeAtmosphere, updateBuildingLods, updateSkyscraperInteriors } from './world.js';
import { tigers } from './verdant.js';
import { clearWantedLevel, copFrame, hurtCop, damageNpc, damageWildlife, bears, deer, rats, killRat, pp, ratFrame, reviveRats, setFaceMood, updateNPCs, updatePickpocket, canPickpocket } from './npcs.js';
import { advanceJet, ski, jetPrompt, getWaterBedAt, getWaterBodyAt, getWaterHeightAt, isSwimming, sampleOceanWave, swimState } from './water.js';
import { onMoon, wearingSuit, boundEVA, outsideHabitat, lunarFloor } from './moonBase.js';
import { fitSuit } from './lunarSuit.js';
import { disposeCharacterRig, buildCharacterRig, buildPlayerRigMesh, createFirstPersonArm, makeClothMat, makeSkinMat } from './characterModels.js';

const _craterGeo = new THREE.CircleGeometry(3.4, 24);
const _craterMat = new THREE.MeshBasicMaterial({ color: 0x1c1917 });
const _shockGeo = new THREE.RingGeometry(0.8, 1.4, 28);
const _shockMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.9 });

const _craterMesh = new THREE.Mesh(_craterGeo, _craterMat);
_craterMesh.rotation.x = -Math.PI / 2;
_craterMesh.visible = false;
worldRoot.add(_craterMesh);

const _shockwaveMesh = new THREE.Mesh(_shockGeo, _shockMat);
_shockwaveMesh.rotation.x = -Math.PI / 2;
_shockwaveMesh.visible = false;
worldRoot.add(_shockwaveMesh);

export { buildCharacterRig, buildPlayerRigMesh, createFirstPersonArm };

const _elCache = new Map();
function getEl(id) {
  let el = _elCache.get(id);
  if (!el || !el.isConnected) {
    el = document.getElementById(id);
    if (el) _elCache.set(id, el);
  }
  return el;
}

function wrapAngleDiff(a, b) {
  const diff = a - b;
  if (!Number.isFinite(diff)) return 0;
  const twoPi = Math.PI * 2;
  return ((((diff + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
}

const _meteorPosOut = { x: 0, z: 0 };
function clampMeteorPosition(x, z, out = _meteorPosOut) {
  out.x = Math.max(WORLD_BOUNDS.minX + player.radius, Math.min(WORLD_BOUNDS.maxX - player.radius, x));
  out.z = Math.max(WORLD_BOUNDS.minZ + player.radius, Math.min(WORLD_BOUNDS.maxZ - player.radius, z));
  return out;
}

let punchSfxCursor = 0;
function playPunchSfx() {
  if (!sfx.custom('punch')) sfx.playAt('punch' + (1 + punchSfxCursor++ % 3), player, 0.85);
}
function playSwingFast() {
  if (!sfx.custom('batSwing')) sfx.playAt('swingFast', player, 0.85);
}
function playSwingSlow() {
  if (!sfx.custom('batSwing')) sfx.playAt('swingSlow', player, 0.85);
}
let pendingPunchSound = false;

const flameTexture = loadTexture('assets/textures/flame.png');
flameTexture.colorSpace = THREE.SRGBColorSpace;
flameTexture.wrapS = THREE.ClampToEdgeWrapping;
flameTexture.wrapT = THREE.ClampToEdgeWrapping;
const flameMat = new THREE.MeshBasicMaterial({
  map: flameTexture, transparent: true, opacity: 0.95,
  depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
});
const meteorFlame = new THREE.Group();
const meteorFlamePlanes = [];
{
  const FW = 1.65, FL = 5.4;
  const flameGeo = new THREE.PlaneGeometry(FW, FL);
  flameGeo.translate(0, FL / 2, 0);
  for (const spin of [0, Math.PI / 2]) {
    const wrap = new THREE.Group();
    wrap.rotation.x = -Math.PI / 2;
    const plane = new THREE.Mesh(flameGeo, flameMat);
    plane.rotation.y = spin;
    plane.renderOrder = 5;
    wrap.add(plane);
    meteorFlame.add(wrap);
    meteorFlamePlanes.push(plane);
  }
  meteorFlame.position.set(0, 0, -0.22);
  meteorGroup.add(meteorFlame);
}

const SKYDIVE_TRAIL_COUNT = 28;
const _skydiveTrailGeo = new THREE.PlaneGeometry(1.75, 2.35);
const _skydiveTrailPool = Array.from({ length: SKYDIVE_TRAIL_COUNT }, () => {
  const mat = new THREE.MeshBasicMaterial({
    map: flameTexture, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(_skydiveTrailGeo, mat);
  mesh.visible = false;
  mesh.renderOrder = 4;
  worldRoot.add(mesh);
  return { mesh, mat, life: 0, maxLife: 0.48, vx: 0, vy: 0, vz: 0, baseScale: 1, spin: 0 };
});
let _skydiveTrailCursor = 0;
let _skydiveTrailAccum = 0;
let _skydiveDiveBlend = 0;

function resetSkydiveFlameTrail() {
  _skydiveTrailAccum = 0;
  _skydiveDiveBlend = 0;
  for (let i = 0; i < _skydiveTrailPool.length; i++) {
    const p = _skydiveTrailPool[i];
    p.life = 0;
    p.mesh.visible = false;
  }
}

function spawnSkydiveFlameNode(x, y, z, vx, vy, vz, fastDive) {
  const p = _skydiveTrailPool[_skydiveTrailCursor++ % _skydiveTrailPool.length];
  p.maxLife = fastDive ? 0.56 : 0.44;
  p.life = p.maxLife;
  p.mesh.position.set(
    x + (Math.random() - 0.5) * 0.34,
    y + (Math.random() - 0.5) * 0.28,
    z + (Math.random() - 0.5) * 0.34
  );
  p.vx = vx * 0.14 + (Math.random() - 0.5) * 1.4;
  p.vy = Math.max(1.2, -vy * 0.08) + Math.random() * 1.6;
  p.vz = vz * 0.14 + (Math.random() - 0.5) * 1.4;
  p.baseScale = (fastDive ? 1.25 : 0.95) * (0.85 + Math.random() * 0.35);
  p.spin = Math.random() * Math.PI * 2;
  p.mat.opacity = 0.9;
  p.mesh.scale.setScalar(p.baseScale * 0.65);
  p.mesh.visible = true;
}

function stepSkydiveFlameTrail(dt) {
  for (let i = 0; i < _skydiveTrailPool.length; i++) {
    const p = _skydiveTrailPool[i];
    if (!p.mesh.visible) continue;
    p.life -= dt;
    if (p.life <= 0) {
      p.mesh.visible = false;
      continue;
    }
    const age = 1 - p.life / p.maxLife;
    p.mesh.position.x += p.vx * dt;
    p.mesh.position.y += p.vy * dt;
    p.mesh.position.z += p.vz * dt;
    p.mesh.quaternion.copy(camera.quaternion);
    p.mesh.rotateZ(p.spin + age * 1.4);
    const expand = p.baseScale * (0.65 + age * 1.15);
    p.mesh.scale.set(expand, expand * (1 + age * 0.45), 1);
    p.mat.opacity = Math.max(0, (1 - age) * (1 - age) * 0.92);
  }
}

const defaultPlayerAppearance = {
  age: 'adult', height: 1.75,
  gender: 'male', build: 'athletic', topStyle: 'tank', bottomStyle: 'pants', shoeStyle: 'sneakers', hairstyle: 'buzz',
  skinColor: 0xbb7956, irisColor: 0x472818, hairColor: 0x271b17,
  bodyColor: 0x364956, accentColor: 0x29303b, pantsColor: 0x29303b
};
const appearance = levelData?.params?.player?.appearance || {};
const initialPlayerParams = {...defaultPlayerAppearance, ...appearance};
const shortPlayerSleeves = ['tshirt','tank','cop'].includes(initialPlayerParams.topStyle);
export const fpRoot = new THREE.Group();
fpRoot.visible = false;
camera.add(fpRoot);
let hasPlayerLanded = false;
export const skinMat = makeSkinMat(initialPlayerParams.skinColor ?? 0xe2a87e);
export const sleeveMat = makeClothMat(initialPlayerParams.bodyColor ?? 0x1e293b);

export const fpRight = createFirstPersonArm(1, { parent: fpRoot, skinMat, sleeveMat, shortSleeve: shortPlayerSleeves });
export const fpLeft = createFirstPersonArm(-1, { parent: fpRoot, skinMat, sleeveMat, shortSleeve: shortPlayerSleeves });
let vehicleHandsActive = false;
function hasCarHands(v) {
  return v?.entryAnim?.pull || (hasCarCabin(v) && (!gameState.isPassenger || v.entryAnim));
}

const fpKickLeg = new THREE.Group();
fpKickLeg.visible = false;
{
  const pantMat = new THREE.MeshStandardMaterial({ color: initialPlayerParams.pantsColor ?? 0x1f2937, roughness: 0.88, metalness: 0.04 });
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x292524, roughness: 0.82, metalness: 0.08 });
  const soleMat = new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.9, metalness: 0.02 });
  const leg = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 0.72), pantMat);
  leg.position.set(0, 0, -0.36);
  const boot = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.28, 0.13), bootMat);
  boot.position.set(0, 0.06, -0.73);
  const sole = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.29, 0.035), soleMat);
  sole.position.set(0, 0.06, -0.80);
  fpKickLeg.add(leg, boot, sole);
}
fpRoot.add(fpKickLeg);

const DOOR_KICK_DUR = 0.40;
const _doorKick = { timer: 0, blend: 0, camPitch: 0, camRoll: 0 };

function cancelDoorKick() {
  _doorKick.timer = 0;
  _doorKick.blend = 0;
  _doorKick.camPitch = 0;
  _doorKick.camRoll = 0;
  fpKickLeg.visible = false;
}

export function triggerDoorKick(d) {
  if (gameState.inCar || meteorDrop.active || cinematicRespawnActive || legBreak.active || swimState.active || climb.on || player.ragdoll || player.mantle.active || gameState.hp <= 0) return;
  _doorKick.timer = DOOR_KICK_DUR;
  _doorKick.blend = 0;
  _doorKick.camPitch = 0;
  _doorKick.camRoll = 0;
  if (gameState.stamina > 0) {
    gameState.stamina = Math.max(0, gameState.stamina - 6);
    if (gameState.stamina <= 0) player.sprintExhausted = true;
  }
  meteorDrop.cameraShake = Math.max(meteorDrop.cameraShake || 0, 0.22);
  if (d) {
    const col = d.style === 'metal' ? 0x94a3b8 : d.style === 'glass' ? 0xe0f2fe : 0xb45309;
    spawnParticles(d.x, d.y + 0.95, d.z, col, 10, 5.2);
  }
  playSwingFast();
}

function updateDoorKick(dt) {
  if (_doorKick.timer <= 0) return;
  if (gameState.inCar || meteorDrop.active || cinematicRespawnActive || legBreak.active || swimState.active || climb.on || player.ragdoll || player.mantle.active || gameState.hp <= 0) {
    cancelDoorKick();
    return;
  }
  _doorKick.timer = Math.max(0, _doorKick.timer - dt);
  if (_doorKick.timer <= 0) {
    cancelDoorKick();
    return;
  }
  const u = 1 - _doorKick.timer / DOOR_KICK_DUR;
  if (u < 0.18) {
    _doorKick.blend = _punchEaseOut(u / 0.18) * 0.35;
    _doorKick.camPitch = -0.02 * (u / 0.18);
  } else if (u < 0.28) {
    const k = (u - 0.18) / 0.10;
    _doorKick.blend = 0.35 + 0.65 * _punchEaseIn(k);
    _doorKick.camPitch = -0.02 + 0.072 * _punchEaseOut(k);
  } else if (u < 0.42) {
    _doorKick.blend = 1;
    _doorKick.camPitch = 0.052 * (1 - (u - 0.28) / 0.14);
  } else {
    const k = (u - 0.42) / 0.58;
    _doorKick.blend = 1 - _punchSmooth(k);
    _doorKick.camPitch = 0;
  }
  _doorKick.camRoll = u < 0.5 ? Math.sin((u / 0.5) * Math.PI) * 0.042 : 0;
}

const FLASHLIGHT_INTENSITY = 32;
export const spotLight = new THREE.SpotLight(0xfef9c3, 0, 36, Math.PI / 5.5, 0.42, 1.1);
spotLight.position.set(-0.32, -0.24, -0.64);
spotLight.target.position.set(-0.32, -0.24, -10.64);
spotLight.visible = true;
camera.add(spotLight);
camera.add(spotLight.target);

// Reuse the player light so entering the briefing keeps the same shader light count.
hooks.factoryFlashlight = (origin, target) => {
  if (origin) {
    spotLight.position.copy(camera.worldToLocal(origin.clone()));
    spotLight.target.position.copy(camera.worldToLocal(target.clone()));
    spotLight.color.setHex(0xffedbb);
    spotLight.distance = 13;
    spotLight.angle = .34;
    spotLight.penumbra = .5;
    spotLight.decay = 1.5;
    spotLight.intensity = 105;
  } else {
    spotLight.position.set(-.32, -.24, -.64);
    spotLight.target.position.set(-.32, -.24, -10.64);
    spotLight.color.setHex(0xfef9c3);
    spotLight.distance = 36;
    spotLight.angle = Math.PI / 5.5;
    spotLight.penumbra = .42;
    spotLight.decay = 1.1;
    refreshFlashlightBeam();
  }
};

function refreshFlashlightBeam() {
  if (gameState.factoryBlackout) return;
  const lSlot = gameState.leftHotbar[gameState.activeLeftSlot];
  const third = gameState.thirdPerson && tpRig.visible && heldLeftThird?.visible;
  const first = fpRoot.visible && fpLeft.pivot.visible && fpLeft.itemMount.visible;
  const on = gameState.flashlightOn && lSlot?.id === 'flashlight' && !gameState.inCar
    && !meteorDrop.active && !cinematicRespawnActive && !gameState.introActive && (third || first);
  const target = on ? FLASHLIGHT_INTENSITY : 0;
  if (spotLight.intensity !== target) spotLight.intensity = target;
  if (!on) return;
  if (third) {
    // Aim from the hand along the player's view, including when the camera faces the player.
    heldLeftThird.getWorldPosition(spotLight.position);
    const horizontal = Math.cos(player.pitch) * 10;
    spotLight.target.position.set(-Math.sin(player.yaw) * horizontal, Math.sin(player.pitch) * 10,
      -Math.cos(player.yaw) * horizontal).add(spotLight.position);
    camera.worldToLocal(spotLight.position);
    camera.worldToLocal(spotLight.target.position);
  } else {
    spotLight.position.set(-.32, -.24, -.64);
    spotLight.target.position.set(-.32, -.24, -10.64);
  }
}

function syncFpVisibility(nextScreen = gameState.screen) {
  if (nextScreen === 'start') {
    removeAmbulance();
    if (cinematicRespawnActive) {
      cinematicRespawnActive = false;
      wastedTimer = 0;
      showWasted(false);
      wakeupFov = respawnFov;
    }
    if (gameState.introActive) {
      gameState.introActive = false;
      document.body.classList.remove('intro-active');
      const eyes = getEl('wake-eyes');
      if (eyes) eyes.style.display = 'none';
      camera.fov = wakeupFov;
      camera.updateProjectionMatrix();
    }
    hasPlayerLanded = false;
    fpRoot.visible = false;
    resetFpWallTuck();
    refreshFlashlightBeam();
    return;
  }
  if (nextScreen === 'playing' && !meteorDrop.active && !cinematicRespawnActive && !gameState.inCar) {
    if (player.grounded || swimState.active) hasPlayerLanded = true;
    fpRoot.visible = hasPlayerLanded && !gameState.thirdPerson;
    refreshFlashlightBeam();
  }
}

export let playerRig = buildPlayerRigMesh(initialPlayerParams);
export let { tpRig, tpHip, tpTorso, tpHead, tpHair, tpArmL, tpArmR, tpElbowL, tpElbowR, tpLegL, tpLegR, tpKneeL, tpKneeR } = playerRig;
worldRoot.add(tpRig);

let onlineRig = false;
export function dressPlayer(style) {
  if (!style && !onlineRig) return;
  const cfg = style || initialPlayerParams;
  const next = buildPlayerRigMesh(cfg);
  const old = tpRig;
  next.tpRig.position.copy(old.position);
  next.tpRig.rotation.copy(old.rotation);
  next.tpRig.visible = old.visible;
  playerRig = next;
  ({ tpRig, tpHip, tpTorso, tpHead, tpHair, tpArmL, tpArmR, tpElbowL, tpElbowR, tpLegL, tpLegR, tpKneeL, tpKneeR } = next);
  old.removeFromParent();
  worldRoot.add(tpRig);
  fpKickLeg.children[0].material.color.set(cfg.pantsColor ?? cfg.accentColor);
  skinMat.color.set(cfg.skinColor);
  sleeveMat.color.set(cfg.bodyColor);
  onlineRig = !!style;
  syncEquippedMeshes();
  disposeCharacterRig(old);
}

let heldThird=null;
let heldLeftThird=null;
let squeeze = null;
hooks.squeezeDetonator = trigger => {
  if (squeeze || player.ragdoll || gameState.inCar) return;
  squeeze = {time:0, trigger, clicks:0, fired:false};
};
function animateDetonator(dt) {
  if (!squeeze) return;
  const action = squeeze;
  const t = action.time += dt;
  const cancel = gameState.leftHotbar[gameState.activeLeftSlot]?.id !== 'detonator' ||
    gameState.inCar || gameState.screen !== 'playing' || gameState.hp <= 0;
  const beats = [.18,.58,.74,.90];
  while (!cancel && !action.fired && action.clicks < beats.length && t >= beats[action.clicks]) {
    sfx.uiClick();
    if (action.clicks++ === 0) action.fired = !!action.trigger();
  }
  const end = action.fired ? .43 : 1.65;
  const lift = cancel ? 0 : Math.min(1,t/.14,Math.max(0,(end-t)/.2));
  const pressure = lift*Math.max(0,...beats.map(b=>1-Math.abs(t-b)/.08));
  const shake = t>1 && !action.fired ? lift*Math.sin((t-1)*39) : 0;
  for (const model of [fpLeft.itemMount.children[0],heldLeftThird]) {
    const lever = model?.getObjectByName('Squeeze');
    if (lever) lever.rotation.z = -.19*pressure;
  }
  if (lift && !player.ragdoll) {
    fpLeft.pivot.position.set(-.32+.09*lift+.024*shake,-.26+.071*lift+.009*pressure,-.34+.03*lift);
    fpLeft.pivot.rotation.set(.32*lift,-.13*lift+.07*shake,.18*shake-.055*pressure);
    fpLeft.fist.scale.z = 1-.12*pressure;
    tpArmL.rotation.x = .88*lift+.18*shake;
    tpElbowL.rotation.x = .95*lift+.12*pressure;
    tpArmL.rotation.z = -.16*shake;
  }
  if (cancel || t>=end) squeeze=null;
}
const bindArmR = tpArmR.position.clone(), bindArmL = tpArmL.position.clone();
export function syncEquippedMeshes() {
  previousMelee.clear();
  meleeImpact = null;
  if(player.actionWeapon!==gameState.activeRightWeapon){
    player.actionWeapon=gameState.activeRightWeapon;
    player.combo=player.pulseCharge=player.attackTimer=0;
    inputState.fireTap=null;inputState.isPrimaryFireHeld=false;
    cancelPunchCharge();
    _punch.swingActive = false;
    _punch.swingStartWindup = 0;
    _punch.swingPower = 0;
    _punch.guardTimer = 0;
    _punch.guardBlend = 0;
    _punch.hipDrop = 0;
    player._punchChargePower = 0;
  }
  if(heldThird){heldThird.removeFromParent();freeGeo(heldThird);heldThird=null;}
  if(gameState.activeRightWeapon !== 'fists'){
    heldThird=buildRightWeaponMesh(gameState.activeRightWeapon);
    heldThird.position.set(0,-.26,.05);heldThird.rotation.x=-Math.PI/2;tpElbowR.add(heldThird);
    applyModelPreset(gameState.activeRightWeapon, heldThird);
  }
  while (fpRight.itemMount.children.length > 0) {
    const child = fpRight.itemMount.children[0];
    fpRight.itemMount.remove(child);
    freeGeo(child);
  }
  const rId = gameState.activeRightWeapon;
  if (rId !== 'fists') {
    const wm = buildRightWeaponMesh(rId);
    applyModelPreset(rId, wm);
    fpRight.itemMount.add(wm);
  }
  while (fpLeft.itemMount.children.length > 0) {
    const child = fpLeft.itemMount.children[0];
    fpLeft.itemMount.remove(child);
    freeGeo(child);
  }
  const lSlot = gameState.leftHotbar[gameState.activeLeftSlot];
  if (heldLeftThird) {
    heldLeftThird.removeFromParent();
    freeGeo(heldLeftThird);
    heldLeftThird = null;
  }
  if (lSlot && LEFT_ITEMS[lSlot.id]) {
    fpLeft.itemMount.add(buildLeftItemMesh(lSlot.id));
    heldLeftThird = buildLeftItemMesh(lSlot.id);
    heldLeftThird.position.set(0, -.26, .05);
    tpElbowL.add(heldLeftThird);
  }
  refreshFlashlightBeam();
}

function disposeMeteorMesh(m) {
  if (!m) return;
  worldRoot.remove(m);
  if (m.userData?.uniqueGeometry && m.geometry) m.geometry.dispose();
  if (m.userData?.uniqueMaterial && m.material) m.material.dispose();
}

const LEG_BREAK_FALL = 7.6;
const legBreak = { active: false, t: 0, dur: 3.6, severity: 0.5 };
const _legPoseOut = { k: 0, phase: 'down', riseK: 0 };

function triggerLegBreak(fallDist) {
  legBreak.active = true;
  legBreak.t = 0;
  legBreak.dur = THREE.MathUtils.clamp(2.6 + (fallDist - LEG_BREAK_FALL) * 0.12, 2.6, 5.2);
  legBreak.severity = THREE.MathUtils.clamp(0.4 + (fallDist - LEG_BREAK_FALL) / 12, 0.4, 1);
  player.pvx = 0;
  player.pvz = 0;
  player.slideTimer = 0;
  player.airSlideReady = false;
  player.crouching = false;
  player.coyote = 0;
  sfx.hit();
  flashEdge('rgba(239, 68, 68, 0.55)');
  spawnParticles(player.x, player.y + 0.12, player.z, 0xd1d5db, 12, 5.0);
  pushFeed('LEGS GAVE OUT ON IMPACT â€” GIVE THEM A SECOND', 'border-l-rose-500');
}

function clearLegBreak() {
  legBreak.active = false;
  legBreak.t = 0;
}

// STEEP_SLOPE_RAGDOLL_V1
const RAG_SLOPE_START = 0.466;   // ~25 deg: fast fall / ragdoll cannot plant feet
const RAG_SLOPE_CLIFF = 0.72;    // ~36 deg: even shorter drops tumble downhill
const RAG_SLOPE_KEEP = 0.34;     // ~19 deg: hysteresis threshold to keep rolling
const _terrainNormOut = { nx: 0, ny: 1, nz: 0, slope: 0, isTerrain: false };
const _ragRoll = {
  active: false,
  onSlope: false,
  vx: 0, vy: 0, vz: 0,
  spin: 0,
  spinRate: 0,
  yawDir: 0,
  totalFallStartY: 0,
  lastImpactDmgT: 0,
  stuckT: 0,
  age: 0,
  dustT: 0,
  camRoll: 0,
  camPitch: 0,
  nx: 0, ny: 1, nz: 0
};

hooks.blastKnockback = p => {
  if (gameState.inCar || swimState.active || gameState.hp <= 0) return;
  const dx = player.x-p.x, dz = player.z-p.z;
  const distance = Math.hypot(dx,player.y+.8-p.y,dz);
  if (distance >= 5) return;
  const yaw = Math.hypot(dx,dz) > .01 ? Math.atan2(dx,dz) : player.yaw;
  const speed = 10 - distance;
  resetRagdollRoll();
  Object.assign(_ragRoll, {
    active:true, totalFallStartY:player.y, lastImpactDmgT:.65,
    vx:Math.sin(yaw)*speed, vz:Math.cos(yaw)*speed, vy:3.8,
    yawDir:yaw+Math.PI, spinRate:speed
  });
  Object.assign(player,{ragdoll:true,grounded:false,pvx:_ragRoll.vx,pvz:_ragRoll.vz,vy:_ragRoll.vy});
};

hooks.resetArenaMotion=()=>{
  resetRagdollRoll();
  player.slideTimer=player.attackTimer=player.stepTime=0;
  climb.on=false;
  legBreak.active=false;
  swimState.active=false;
};
function resetRagdollRoll() {
  _ragRoll.active = false;
  _ragRoll.onSlope = false;
  _ragRoll.vx = 0;
  _ragRoll.vy = 0;
  _ragRoll.vz = 0;
  _ragRoll.spin = 0;
  _ragRoll.spinRate = 0;
  _ragRoll.totalFallStartY = 0;
  _ragRoll.lastImpactDmgT = 0;
  _ragRoll.stuckT = 0;
  _ragRoll.age = 0;
  _ragRoll.dustT = 0;
  _ragRoll.camRoll = 0;
  _ragRoll.camPitch = 0;
  _ragRoll.nx = 0;
  _ragRoll.ny = 1;
  _ragRoll.nz = 0;
}

function sampleTerrainNormal(x, z, supportY, out = _terrainNormOut) {
  const th = terrainH(x, z);
  if (!Number.isFinite(th) || th <= -90 || Math.abs(supportY - th) > 0.48) {
    out.nx = 0; out.ny = 1; out.nz = 0; out.slope = 0; out.isTerrain = false;
    return out;
  }
  const eps = 0.55;
  const hL0 = terrainH(x - eps, z);
  const hR0 = terrainH(x + eps, z);
  const hD0 = terrainH(x, z - eps);
  const hU0 = terrainH(x, z + eps);
  const hL = (Number.isFinite(hL0) && hL0 > -90) ? hL0 : th;
  const hR = (Number.isFinite(hR0) && hR0 > -90) ? hR0 : th;
  const hD = (Number.isFinite(hD0) && hD0 > -90) ? hD0 : th;
  const hU = (Number.isFinite(hU0) && hU0 > -90) ? hU0 : th;
  const dhdx = (hR - hL) / (2 * eps);
  const dhdz = (hU - hD) / (2 * eps);
  const invLen = 1 / Math.hypot(-dhdx, 1, -dhdz);
  out.nx = -dhdx * invLen;
  out.ny = invLen;
  out.nz = -dhdz * invLen;
  out.slope = Math.hypot(dhdx, dhdz);
  out.isTerrain = true;
  return out;
}

function legBreakPose(out = _legPoseOut) {
  const t = legBreak.t, d = legBreak.dur;
  const downT = 0.4, riseLen = 1.5, riseStart = d - riseLen;
  if (t < downT) {
    out.k = t / downT;
    out.phase = 'down';
    out.riseK = 0;
    return out;
  }
  if (t < riseStart) {
    out.k = 1;
    out.phase = 'hold';
    out.riseK = 0;
    return out;
  }
  const r = THREE.MathUtils.clamp((t - riseStart) / riseLen, 0, 1);
  const ease = r * r * (3 - 2 * r);
  out.k = 1 - ease;
  out.phase = 'rise';
  out.riseK = ease;
  return out;
}

const _idleOut = {
  armLx: 0, armLz: 0, armRx: 0, armRz: 0,
  elbowL: 0, elbowR: 0, torsoX: 0, torsoY: 0,
  headX: 0, headY: 0, hipY: 0
};
function idlePoseTargets(elapsed, out = _idleOut) {
  out.armLx = 0; out.armLz = 0; out.armRx = 0; out.armRz = 0;
  out.elbowL = 0; out.elbowR = 0; out.torsoX = 0; out.torsoY = 0;
  out.headX = 0; out.headY = 0; out.hipY = 0;

  const breath = Math.sin(elapsed * 1.5);
  out.torsoX = breath * 0.02;
  out.hipY = breath * 0.012;
  out.armLz = -0.03 - breath * 0.02;
  out.armRz = 0.03 + breath * 0.02;

  const cycle = 14.0;
  const phase = elapsed % cycle;
  const mode = Math.floor(elapsed / cycle) % 3;
  if (mode === 1 && phase < 3.2) {
    const k = Math.sin((phase / 3.2) * Math.PI);
    out.armRx = 1.15 * k;
    out.armRz = 0.35 * k;
    out.elbowR = 1.35 * k;
    out.headX = 0.28 * k;
    out.headY = -0.12 * k;
  } else if (mode === 2 && phase < 4.0) {
    const k = Math.sin((phase / 4.0) * Math.PI);
    out.armLx = 2.4 * k;
    out.armRx = 2.4 * k;
    out.armLz = -0.5 * k;
    out.armRz = 0.5 * k;
    out.elbowL = 0.4 * k;
    out.elbowR = 0.4 * k;
    out.torsoX = -0.18 * k;
    out.headX = -0.22 * k;
  }
  return out;
}

let wasSwimming = false;
let swimO2Warned = false;
let swimDrownT = 0;

const SEWER_LIGHT_COUNT = 4;
const SEWER_LIGHT_FADE = 0.2;
const SEWER_LIGHT_BASE = 30;
const sewerLightSlots = Array.from({ length: SEWER_LIGHT_COUNT }, () => ({
  light: null, fixture: null, fade: 0, target: 0
}));
let sewerLightSortT = 0;

function initSewerLightSlots() {
  for (let s = 0; s < sewerLightSlots.length; s++) {
    const slot = sewerLightSlots[s];
    if (!slot.light) {
      const l = new THREE.PointLight(0xffd27a, 0, 20, 2);
      l.visible = true;       
      l.userData.baseIntensity = SEWER_LIGHT_BASE;
      scene.add(l);
      slot.light = l;
    }
  }
}

function sewerFlicker(fixture, dt) {
  const chance = 1 - Math.pow(0.99, dt * 60);
  const lerp = 1 - Math.pow(0.9, dt * 60);
  let f = fixture.userData._flick;
  if (f === undefined) f = fixture.userData._flick = SEWER_LIGHT_BASE;
  if (Math.random() < chance) f = 10 + Math.random() * 30;
  else f += (SEWER_LIGHT_BASE - f) * lerp;
  fixture.userData._flick = f;
  return f;
}

function updateSewerLights(dt, elapsed, active) {
  const n = sewerLights.length;
  const step = dt / SEWER_LIGHT_FADE;

  if (!active || n === 0) {
    for (let s = 0; s < sewerLightSlots.length; s++) {
      const slot = sewerLightSlots[s];
      slot.target = 0;
      slot.fade = Math.max(0, slot.fade - step);
      if (slot.light) slot.light.intensity = SEWER_LIGHT_BASE * slot.fade;
    }
    sewerLightSortT = 0;
    return;
  }

  sewerLightSortT -= dt;
  if (sewerLightSortT <= 0) {
    sewerLightSortT = 0.2;   
    const order = [];
    for (let i = 0; i < n; i++) {
      const l = sewerLights[i];
      const dx = l.position.x - player.x, dz = l.position.z - player.z;
      order.push([i, dx * dx + dz * dz]);
    }
    order.sort((a, b) => a[1] - b[1]);

    const desired = new Set();
    for (let k = 0; k < SEWER_LIGHT_COUNT && k < order.length; k++) desired.add(order[k][0]);
    const keep = new Set();
    for (let k = 0; k < SEWER_LIGHT_COUNT + 2 && k < order.length; k++) keep.add(order[k][0]);
    const held = new Set();
    for (let s = 0; s < sewerLightSlots.length; s++) {
      const fx = sewerLightSlots[s].fixture;
      if (fx) {
        held.add(fx.userData.sewerIndex);
        if (keep.has(fx.userData.sewerIndex)) desired.add(fx.userData.sewerIndex);
      }
    }
    for (let s = 0; s < sewerLightSlots.length; s++) {
      const slot = sewerLightSlots[s];
      if (slot.fixture && !desired.has(slot.fixture.userData.sewerIndex)) slot.target = 0;
    }
    for (const idx of desired) {
      if (held.has(idx)) continue;
      let free = null;
      for (let s = 0; s < sewerLightSlots.length; s++) {
        const slot = sewerLightSlots[s];
        if (!slot.fixture && slot.fade <= 0) { free = slot; break; }
      }
      if (!free) break;
      const l = sewerLights[idx];
      l.userData.sewerIndex = idx;
      free.fixture = l;
      free.fade = 0;
      free.target = 1;
      free.light.position.copy(l.position);
      held.add(idx);
    }
  }

  for (let s = 0; s < sewerLightSlots.length; s++) {
    const slot = sewerLightSlots[s];
    if (slot.fade < slot.target) slot.fade = Math.min(slot.target, slot.fade + step);
    else if (slot.fade > slot.target) slot.fade = Math.max(slot.target, slot.fade - step);
    if (slot.fixture && slot.fade <= 0 && slot.target === 0) slot.fixture = null;
    if (slot.light) {
      if (slot.fixture) {
        slot.light.position.copy(slot.fixture.position);
        slot.light.intensity = sewerFlicker(slot.fixture, dt) * slot.fade;
      } else {
        slot.light.intensity = 0;
      }
    }
  }
}

function swimInputActive() {
  return Boolean(keys['KeyW'] || keys['KeyA'] || keys['KeyS'] || keys['KeyD']
    || keys['ArrowUp'] || keys['ArrowDown'] || keys['ArrowLeft'] || keys['ArrowRight']);
}
function swimDiveHeld() {
  return Boolean(keys['KeyC'] || keys['ControlLeft'] || keys['ControlRight']);
}
function swimSprintHeld() {
  return Boolean(keys['ShiftLeft'] || keys['ShiftRight']);
}

export function clearSwimPosture() {
  swimState.active = swimState.jet = false;
  gameState.boardReady = false;
  swimState.submerged = false;
  swimState.wading = false;
  swimState.vx = 0;
  swimState.vy = 0;
  swimState.vz = 0;
  swimState.oxygen = swimState.maxOxygen;
  swimState.drownTick = 0;
  swimState.lastBodyId = null;
  swimO2Warned = false;
  swimDrownT = 0;
  wasSwimming = false;
  tpHip.rotation.set(0, 0, 0);
  tpHead.rotation.set(0, 0, 0);
  tpTorso.rotation.set(0, 0, 0);
  camera.rotation.z = 0;
}

// One freestyle cycle in torso space (outward, forward, up). Sample
// directions so each avatar keeps its own upper arm and forearm lengths.
function swimCurve(points) {
  return new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)), true, 'catmullrom');
}
const swimUpper = swimCurve([
  [.06,1,-.08], [.12,1,-.08], [.46,.86,-.2], [.72,.23,-.58],
  [.46,-.68,-.53], [.22,-1,.06], [.72,-.48,.56], [.72,.54,.4]
]);
const swimLower = swimCurve([
  [-.08,1,-.15], [-.14,.96,-.3], [-.34,.56,-.78], [-.56,-.18,-.82],
  [-.32,-.86,-.43], [.02,-1,-.12], [.12,-.22,-.96], [-.3,.83,-.52]
]);
const swimAxis = new THREE.Vector3(), swimDir = new THREE.Vector3();
const swimTurn = new THREE.Quaternion();
let swimPitch = 0;

function crawlArm(arm, elbow, hand, side, phase) {
  const t = (phase / (2 * Math.PI)) % 1;
  swimUpper.getPoint(t, swimDir).normalize();
  swimDir.x *= side;
  // Rotate through the outside of the shoulder to avoid a twist at full reach.
  swimAxis.set(side, 0, 0);
  arm.quaternion.setFromUnitVectors(swimAxis, swimDir);
  arm.quaternion.multiply(swimTurn.setFromUnitVectors(swimDir.copy(elbow.position).normalize(), swimAxis));
  swimLower.getPoint(t, swimDir).normalize();
  swimDir.x *= side;
  swimDir.applyQuaternion(swimTurn.copy(arm.quaternion).invert());
  elbow.quaternion.setFromUnitVectors(swimAxis.copy(hand.position).normalize(), swimDir);
}

function swimDiving() {
  return swimState.submerged && (swimState.vy < -1.1 || swimDiveHeld());
}

function animateSwimRig(dt, elapsed) {
  const wb = getWaterBodyAt(player.x, player.z);
  const depth = wb?.field ? wb.surfaceY - wb.bedFn(player.x, player.z) : 99;
  const wave = wb ? sampleOceanWave(player.x, player.z, elapsed, wb.waveScale, depth, !!wb.field) : 0;
  const ph = swimState.strokePhase;
  const moving = swimInputActive();
  const diving = swimDiving();
  const ascending = swimState.vy > 1.2 || keys['Space'];
  const look = THREE.MathUtils.clamp(swimState.pitch || 0, -1.2, 1.2);
  const target = diving ? Math.max(-2.35, -1.57 + Math.min(-.32, look))
    : ascending ? -1.04 : !moving ? -.42
    : swimState.submerged ? THREE.MathUtils.clamp(-1.57 + look, -2.35, -.75) : -1.47;
  swimPitch = THREE.MathUtils.damp(swimPitch, target, 12, dt);
  const roll = moving && !diving ? -Math.sin(ph + .38) * (swimState.submerged ? .35 : .59) : 0;
  const breath = swimState.submerged ? 0 : THREE.MathUtils.smoothstep(roll, .12, .57);
  tpRig.position.set(player.x, player.y - .09 + wave * .45 + Math.sin(ph * 2) * .018, player.z);
  tpRig.rotation.y = swimState.yaw;
  tpHip.rotation.set(swimPitch, roll * .42, 0);
  tpHip.position.y = .88;
  tpHip.scale.y = 1;
  tpTorso.rotation.y = roll * .58;
  tpHead.rotation.set(moving || diving ? .14 + breath * .13 : .36, -.82 * roll + breath * 1.15, 0);

  if (diving) {
    // Streamline with the hands together and a dolphin kick trailing the hips.
    const beat = ph * 2;
    tpArmL.rotation.set(3.09, 0, .22);
    tpArmR.rotation.set(3.09, 0, -.22);
    tpLegL.rotation.x = tpLegR.rotation.x = .26 * Math.sin(beat);
    tpKneeL.rotation.x = tpKneeR.rotation.x = -.24 + .22 * Math.sin(beat - 1.2);
  } else if (moving) {
    crawlArm(tpArmL, tpElbowL, playerRig.tpHandL, -1, ph);
    crawlArm(tpArmR, tpElbowR, playerRig.tpHandR, 1, ph + Math.PI);
    // Six alternating kicks per arm cycle, with the knees following the hips.
    const beat = ph * 3, kick = Math.sin(beat) * (swimSprintHeld() ? .25 : .19);
    const bend = .15 * Math.sin(beat - 1.15);
    tpLegL.rotation.x = .08 + kick;
    tpLegR.rotation.x = .08 - kick;
    tpKneeL.rotation.x = -.17 + bend;
    tpKneeR.rotation.x = -.17 - bend;
  } else {
    const s = Math.sin(ph * .8), c = Math.cos(ph * .8);
    tpArmL.rotation.set(.85 + s * .24, 0, -.85 - c * .18);
    tpArmR.rotation.set(.85 - s * .24, 0, .85 + c * .18);
    tpElbowL.rotation.x = .55 + s * .2;
    tpElbowR.rotation.x = .55 - s * .2;
    tpLegL.rotation.x = s * .32;
    tpLegR.rotation.x = -s * .32;
    tpKneeL.rotation.x = -(.45 + Math.max(0, s) * .3);
    tpKneeR.rotation.x = -(.45 + Math.max(0, -s) * .3);
  }
}

// Camera-space reach, dropping below view during the push past the hip.
const swimReach = swimCurve([
  [.21,-.16,-.32], [.2,-.16,-.35], [.26,-.22,-.23], [.33,-.32,-.06],
  [.4,-.42,.18], [.5,-.35,.28], [.56,-.15,.15], [.39,-.08,-.12]
]);
function swimViewArm(pivot, side, phase, moving, diving) {
  pivot.visible = true;
  if (diving) {
    pivot.position.set(side * .14, -.18, -.34);
    pivot.rotation.set(.08, side * .14, side * .1);
  } else if (moving) {
    const t = (phase / (2 * Math.PI)) % 1;
    swimReach.getPoint(t, pivot.position);
    pivot.position.x *= side;
    swimLower.getPoint(t, swimDir);
    pivot.rotation.set(.19 + .84 * swimDir.z, -side * swimDir.x * .48, side * .24 * Math.sin(phase));
  } else {
    pivot.position.set(side * (.33 + .08 * Math.cos(phase)), -.29, -.18);
    pivot.rotation.set(-.16, side * (.18 + .18 * Math.sin(phase)), side * .32);
  }
}

function animateSwimFirstPerson() {
  const moving = swimInputActive(), diving = swimDiving();
  swimViewArm(fpLeft.pivot, -1, swimState.strokePhase, moving, diving);
  swimViewArm(fpRight.pivot, 1, swimState.strokePhase + Math.PI, moving, diving);
}

function updateSwimFeedback(dt) {
  const sprinting = swimInputActive() && swimSprintHeld();
  gameState.stamina = Math.max(0, Math.min(200, gameState.stamina + (sprinting ? -6 : 12) * dt));
  if (swimState.submerged) {
    swimState.oxygen = Math.max(0, swimState.oxygen - (sprinting ? 8.5 : 5.5) * dt);
    if (swimState.oxygen <= 25 && !swimO2Warned) {
      swimO2Warned = true;
      pushFeed('LOW OXYGEN â€” SURFACE FOR AIR!', 'border-l-amber-400');
    }
    if (swimState.oxygen <= 0) {
      swimDrownT += dt;
      if (swimDrownT >= 1.0) {
        swimDrownT = 0;
        applyPlayerDamage(12, 'DROWNING');
      }
    }
  } else {
    swimState.oxygen = Math.min(swimState.maxOxygen, swimState.oxygen + 22 * dt);
    if (swimState.oxygen > 35) swimO2Warned = false;
    swimDrownT = 0;
  }
}

// A vault is a committed arc over a thin obstacle. The original mantle
// remains the fallback for deep obstacles, stationary jumps and higher lips.
function vaultPose(m,t) {
  const s=t*t*(3-2*t);
  const lift=Math.min(1,t*4.5,(1-t)*4.5);
  return [m.startX+(m.endX-m.startX)*s,m.startY+(m.endY-m.startY)*s+m.arc*lift*(2-lift),m.startZ+(m.endZ-m.startZ)*s];
}
function roomAt(x,y,z,h=player.height){
  return !collidesHorizontally(x,z,y,h,player.radius,.08) && !collidesWithVehicle(x,z,y,h,player.radius);
}
export function tryVault(){
  if(!player.grounded || gameState.inCar || meteorDrop.active || climb.on || swimState.active ||
     player.crouching || player.slideTimer>0 || player.mantle.active || player.stepTime>0 ||
     legBreak.active || player.ragdoll || gameState.stamina<9 || player.attackTimer>0 ||
     !(keys.ShiftLeft || keys.ShiftRight) || !(keys.KeyW || keys.ArrowUp))return false;
  const {x,y,z,yaw,pvx,pvz,radius}=player, dx=-Math.sin(yaw),dz=-Math.cos(yaw);
  const speed=dx*pvx+dz*pvz;
  if(speed<2.6)return false;
  const candidates=hooks.queryWorldBoxes?.(x,z,2.9) || worldBoxes;
  let near=Infinity,far=0,top=0;
  for(const b of candidates){
    const rise=b.maxY-y;
    if(b.dead || rise<.43 || rise>1.18 || !b.climbable || b.ramp) continue;
    // Slab intersection along the forward ray, ignoring glancing corners.
    let a=0,c=3;
    for(const [o,d,min,max] of [[x,dx,b.minX,b.maxX],[z,dz,b.minZ,b.maxZ]]){
      if(Math.abs(d)<.001){if(o<min||o>max)c=-1;continue;}
      const u=(min-o)/d,v=(max-o)/d;
      a=Math.max(a,Math.min(u,v));c=Math.min(c,Math.max(u,v));
    }
    if(a>c || a>1.3 || a>=near || c-a>1.12)continue;
    near=a;far=c;top=rise;
  }
  if(!top)return false;
  const travel=far+radius+.34, endX=x+dx*travel,endZ=z+dz*travel;
  const endY=computeSupportFloor(endX,endZ,y,.18);
  if(Math.abs(y-endY)>.36 || !roomAt(endX,endY,endZ) || getWaterBodyAt(endX,endZ))return false;
  const m={startX:x,startY:y,startZ:z,endX,endY,endZ,arc:top+.16+Math.max(0,y-endY),
    active:true,vault:true,timer:0,duration:Math.max(.35,travel/6.6),carryX:dx*speed*.84,carryZ:dz*speed*.84};
  for(let i=1;i<25;i++){
    const [X,Y,Z]=vaultPose(m,i/25);
    if(!roomAt(X,Y,Z,1.55))return false;
  }
  Object.assign(player.mantle,m);
  player.vy=0;player.grounded=false;gameState.stamina-=9;
  sfx.mantle();
  return true;
}
const actionTimers=['stepCD','combo'];
export function tryStep(){
  if(gameState.inCar || climb.on || meteorDrop.active || swimState.active || player.ragdoll || legBreak.active ||
     player.mantle.active || player.slideTimer>0 || player.stepCD>0 || !player.grounded ||
     player.crouching || player.attackTimer>0 || _bat.charging || _punch.charging) return false;
  if(gameState.stamina<18){pushFeed('STEP  /  NEED 18 STAMINA','border-l-amber-400');return false;}
  const h=+!!(keys.KeyD||keys.ArrowRight)-+!!(keys.KeyA||keys.ArrowLeft);
  const v=+!!(keys.KeyW||keys.ArrowUp)-+!!(keys.KeyS||keys.ArrowDown);
  const n=Math.hypot(h,v);
  if(!n)return false;
  const s=Math.sin(player.yaw),c=Math.cos(player.yaw);
  player.stepX=(h*c-v*s)/n; player.stepZ=(-h*s-v*c)/n;
  player.stepTime=.205; player.stepCD=.82;
  gameState.stamina-=18;
  sfx.playAt('stepSoft', player, 0.38, 1.28);
  return true;
}
export function findMantleTarget() {
  if (gameState.inCar || player.mantle.active || meteorDrop.active || legBreak.active || player.ragdoll) return null;
  if (swimState.active && swimState.submerged) return null;
  const fwdX = -Math.sin(player.yaw);
  const fwdZ = -Math.cos(player.yaw);
  const probeX = player.x + fwdX * 0.95;
  const probeZ = player.z + fwdZ * 0.95;
  const landX = player.x + fwdX * 1.48;
  const landZ = player.z + fwdZ * 1.48;
  const landMinX = landX - 0.3, landMaxX = landX + 0.3;
  const landMinZ = landZ - 0.3, landMaxZ = landZ + 0.3;
  const query = hooks.queryWorldBoxes;
  let bestTop = null;
  const probeCands = query ? query(probeX, probeZ, 1.0).slice() : worldBoxes;
  for (let i = 0; i < probeCands.length; i++) {
    const b = probeCands[i];
    if (!b.climbable) continue;
    if (probeX < b.minX - 0.35 || probeX > b.maxX + 0.35 || probeZ < b.minZ - 0.35 || probeZ > b.maxZ + 0.35) continue;
    const rise = b.maxY - player.y;
    if (rise >= 0.45 && rise <= 2.38 && (bestTop === null || b.maxY > bestTop)) {
      let blockedAbove = false;
      const landCands = query ? query(landX, landZ, 0.5) : worldBoxes;
      for (let j = 0; j < landCands.length; j++) {
        const ob = landCands[j];
        if (ob === b) continue;
        if (landMaxX > ob.minX && landMinX < ob.maxX && landMaxZ > ob.minZ && landMinZ < ob.maxZ) {
          if (ob.maxY > b.maxY + 0.1 && ob.minY < b.maxY + 1.55) {
            blockedAbove = true;
            break;
          }
        }
      }
      if (!blockedAbove) bestTop = b.maxY;
    }
  }
  if (bestTop === null) return null;
  return { x: landX, y: bestTop, z: landZ };
}

export function getNearestElevatorPad() {
  if (gameState.inCar || meteorDrop.active || legBreak.active) return null;
  for (let i = 0; i < skyscrapers.length; i++) {
    const sk = skyscrapers[i];
    if (sk.destroyed) continue;
    const lobbyDx = player.x - sk.lobbyPad.x, lobbyDz = player.z - sk.lobbyPad.z;
    if (lobbyDx * lobbyDx + lobbyDz * lobbyDz < 4.84 && Math.abs(player.y - sk.lobbyPad.y) < 1.5) {
      return { sk, toRoof: true, dest: sk.roofPad };
    }
    const roofDx = player.x - sk.roofPad.x, roofDz = player.z - sk.roofPad.z;
    if (roofDx * roofDx + roofDz * roofDz < 5.76 && Math.abs(player.y - sk.roofPad.y) < 1.8) {
      return { sk, toRoof: false, dest: sk.lobbyPad };
    }
  }
  return null;
}

const BAT_CHARGE_MIN = 0.14;
const BAT_CHARGE_MAX = 0.90;
const BAT_QUICK_DUR = 0.42;
const BAT_MAX_DUR = 0.56;
const _bat = {
  charging: false,
  chargeTime: 0,
  charge: 0,
  windup: 0,
  sawHeld: false,
  grace: 0,
  swingActive: false,
  swingStartWindup: 0,
  swingPower: 0,
  camRoll: 0,
  fullPulse: 0,
  hudWrap: null,
  hudFill: null,
  listenersBound: false
};
const _batFpOut = { dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0, camRoll: 0 };
const _batPoseTmp = { dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0, camRoll: 0 };
const _batPoseA = { dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0, camRoll: 0 };
const _batPoseB = { dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0, camRoll: 0 };

function isBatWeapon(w) {
  if (!w || w.isRanged) return false;
  const id = String(w.id || gameState.activeRightWeapon || '');
  const name = String(w.name || '');
  return /(?:^|[^a-z])bat(?:[^a-z]|$)|baseball/i.test(id) || /(?:^|[^a-z])bat(?:[^a-z]|$)|baseball/i.test(name);
}

function isChargedMeleeWeapon(w) {
  return isBatWeapon(w) || w?.id === 'machete';
}

function _batSmooth(t) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}
function _batEaseOut(t) {
  const u = 1 - Math.max(0, Math.min(1, t));
  return 1 - u * u * u;
}
function _batEaseIn(t) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * u;
}
function _batEaseInQuad(t) {
  const u = Math.max(0, Math.min(1, t));
  return u * u;
}
function _batLerpPose(out, a, b, u) {
  out.dx = a.dx + (b.dx - a.dx) * u;
  out.dy = a.dy + (b.dy - a.dy) * u;
  out.dz = a.dz + (b.dz - a.dz) * u;
  out.rx = a.rx + (b.rx - a.rx) * u;
  out.ry = a.ry + (b.ry - a.ry) * u;
  out.rz = a.rz + (b.rz - a.rz) * u;
  out.camRoll = a.camRoll + (b.camRoll - a.camRoll) * u;
}
function _batSetRestPose(out) {
  out.dx = 0; out.dy = 0; out.dz = 0;
  out.rx = 0; out.ry = 0; out.rz = 0; out.camRoll = 0;
}
function _batSetWindupPose(out, w) {
  out.dx = -0.06 * w;
  out.dy = 0.07 * w;
  out.dz = -0.08 * w;
  out.rx = 0.20 * w;
  out.ry = -0.22 * w;
  out.rz = -0.48 * w;
  out.camRoll = -0.025 * w;
}
function _batSetMidStrikePose(out, power) {
  out.dx = -0.18;
  out.dy = 0.06;
  out.dz = -0.12;
  out.rx = -0.58;
  out.ry = 0.10;
  out.rz = 0.88;
  out.camRoll = 0.022 * (0.5 + 0.5 * power);
}
function _batSetFollowPose(out, power) {
  const k = Math.min(1.15, 0.85 + 0.30 * power);
  const kr = Math.min(1.08, 0.85 + 0.25 * power);
  out.dx = -0.34 * k;
  out.dy = 0.04;
  out.dz = -0.08;
  out.rx = -0.42;
  out.ry = 0.34 * k;
  out.rz = 1.36 * kr;
  out.camRoll = 0.036 * (0.45 + 0.55 * power);
}

function _evalBatFpPose(out, elapsed) {
  if (_bat.charging) {
    _batSetWindupPose(out, _bat.windup);
    if (_bat.charge > 0.35) {
      const trem = (_bat.charge - 0.35) / 0.65;
      out.dx += Math.sin(elapsed * 47) * 0.004 * trem;
      out.dy += Math.cos(elapsed * 53) * 0.004 * trem;
      out.rz += Math.sin(elapsed * 41) * 0.015 * trem;
    }
    return true;
  }
  if (!_bat.swingActive || player.attackTimer <= 0) return false;
  const t = Math.max(0, Math.min(1, 1 - player.attackTimer / Math.max(0.001, player.attackDuration)));
  const p = _bat.swingPower;
  const sw = _bat.swingStartWindup;
  if (sw > 0.12) {
    if (t < 0.15) {
      _batSetWindupPose(_batPoseA, sw);
      _batSetMidStrikePose(_batPoseB, p);
      _batLerpPose(out, _batPoseA, _batPoseB, _batEaseIn(t / 0.15));
    } else if (t < 0.30) {
      _batSetMidStrikePose(_batPoseA, p);
      _batSetFollowPose(_batPoseB, p);
      _batLerpPose(out, _batPoseA, _batPoseB, _batEaseOut((t - 0.15) / 0.15));
    } else if (t < 0.44) {
      _batSetFollowPose(out, p);
    } else {
      _batSetFollowPose(_batPoseA, p);
      _batSetRestPose(_batPoseB);
      _batLerpPose(out, _batPoseA, _batPoseB, _batSmooth((t - 0.44) / 0.56));
    }
  } else {
    if (t < 0.18) {
      _batSetRestPose(_batPoseA);
      _batSetWindupPose(_batPoseB, 0.58);
      _batLerpPose(out, _batPoseA, _batPoseB, _batEaseOut(t / 0.18));
    } else if (t < 0.33) {
      _batSetWindupPose(_batPoseA, 0.58);
      _batSetMidStrikePose(_batPoseB, 0);
      _batLerpPose(out, _batPoseA, _batPoseB, _batEaseInQuad((t - 0.18) / 0.15));
    } else if (t < 0.47) {
      _batSetMidStrikePose(_batPoseA, 0);
      _batSetFollowPose(_batPoseB, 0);
      _batLerpPose(out, _batPoseA, _batPoseB, _batEaseOut((t - 0.33) / 0.14));
    } else if (t < 0.56) {
      _batSetFollowPose(out, 0);
    } else {
      _batSetFollowPose(_batPoseA, 0);
      _batSetRestPose(_batPoseB);
      _batLerpPose(out, _batPoseA, _batPoseB, _batSmooth((t - 0.56) / 0.44));
    }
  }
  return true;
}

function ensureBatChargeHud() {
  if (_bat.hudWrap || typeof document === 'undefined') return;
  const wrap = document.createElement('div');
  wrap.id = 'bat-charge-hud';
  wrap.style.cssText = 'position:fixed;left:50%;top:calc(50% + 26px);transform:translateX(-50%);width:88px;height:6px;background:rgba(15,23,42,0.72);border:1px solid rgba(255,255,255,0.28);border-radius:999px;overflow:hidden;pointer-events:none;z-index:60;display:none;box-shadow:0 2px 6px rgba(0,0,0,0.45);';
  const fill = document.createElement('div');
  fill.style.cssText = 'height:100%;width:0%;background:#facc15;border-radius:999px;';
  wrap.appendChild(fill);
  (document.body || document.documentElement).appendChild(wrap);
  _bat.hudWrap = wrap;
  _bat.hudFill = fill;
}

function updateBatChargeHud() {
  if (!_bat.charging) {
    if (_bat.hudWrap && _bat.hudWrap.style.display !== 'none') _bat.hudWrap.style.display = 'none';
    return;
  }
  ensureBatChargeHud();
  if (!_bat.hudWrap || !_bat.hudFill) return;
  if (_bat.chargeTime < 0.08) {
    if (_bat.hudWrap.style.display !== 'none') _bat.hudWrap.style.display = 'none';
    return;
  }
  _bat.hudWrap.style.display = 'block';
  const pct = Math.max(4, Math.min(100, Math.round((_bat.charge > 0 ? _bat.charge : _bat.windup * 0.22) * 100)));
  _bat.hudFill.style.width = pct + '%';
  const c = _bat.charge;
  _bat.hudFill.style.background = c >= 0.99 ? 'linear-gradient(90deg,#f97316,#ef4444,#fef08a)' : c > 0.5 ? '#f97316' : '#facc15';
  _bat.hudWrap.style.boxShadow = c >= 0.99 ? '0 0 12px rgba(249,115,22,0.85)' : '0 2px 6px rgba(0,0,0,0.45)';
}

function cancelBatCharge() {
  _bat.charging = false;
  _bat.chargeTime = 0;
  _bat.charge = 0;
  _bat.windup = 0;
  _bat.sawHeld = false;
  _bat.grace = 0;
  _bat.fullPulse = 0;
  updateBatChargeHud();
}

function releaseBatSwing() {
  if (!_bat.charging) return;
  const w = RIGHT_WEAPONS[gameState.activeRightWeapon] || RIGHT_WEAPONS.fists;
  if (!isChargedMeleeWeapon(w) || gameState.inCar || meteorDrop.active || legBreak.active || cinematicRespawnActive || gameState.weaponWheelOpen || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen || swimState.active || player.mantle.active || player.ragdoll) {
    cancelBatCharge();
    return;
  }
  const hadWindup = _bat.sawHeld && _bat.chargeTime >= BAT_CHARGE_MIN;
  const power = hadWindup ? _bat.charge : 0;
  const startWindup = _bat.sawHeld ? _bat.windup : 0;
  const baseCd = Number.isFinite(w.cooldown) ? w.cooldown : 0.45;
  const dur = Math.max(baseCd * (hadWindup ? (1 + power * 0.25) : 1), hadWindup ? (BAT_QUICK_DUR + (BAT_MAX_DUR - BAT_QUICK_DUR) * power) : BAT_QUICK_DUR);
  cancelBatCharge();
  _bat.swingActive = true;
  _bat.swingStartWindup = startWindup;
  _bat.swingPower = power;
  player.attackDuration = dur;
  player.attackTimer = dur;
  player.hitApplied = false;
  meleeImpact = null;
  player._batChargePower = power;
  if (power > 0.45) playSwingSlow();
  else playSwingFast();
}

function bindBatListeners() {
  if (_bat.listenersBound || typeof window === 'undefined') return;
  _bat.listenersBound = true;
  const onUp = (e) => {
    if (e.button === 0 && _bat.charging) releaseBatSwing();
  };
  window.addEventListener('pointerup', onUp);
  window.addEventListener('mouseup', onUp);
  window.addEventListener('blur', () => { if (_bat.charging) cancelBatCharge(); });
}

function updateBatChargeState(dt) {
  const w = RIGHT_WEAPONS[gameState.activeRightWeapon];
  if (_bat.swingActive && !isChargedMeleeWeapon(w)) {
    _bat.swingActive = false;
    _bat.swingStartWindup = 0;
    _bat.swingPower = 0;
    player._batChargePower = 0;
  }
  if (!_bat.charging) {
    if (!_bat.swingActive) {
      _bat.camRoll *= Math.exp(-12 * Math.min(0.1, dt || 0.016));
      if (Math.abs(_bat.camRoll) < 0.0005) _bat.camRoll = 0;
    }
    updateBatChargeHud();
    return;
  }
  if (!isChargedMeleeWeapon(w) || gameState.inCar || meteorDrop.active || legBreak.active || cinematicRespawnActive || gameState.weaponWheelOpen || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen || swimState.active || player.mantle.active || player.ragdoll || gameState.isAiming) {
    cancelBatCharge();
    return;
  }
  if (inputState.isPrimaryFireHeld) {
    _bat.sawHeld = true;
    _bat.chargeTime = Math.min(BAT_CHARGE_MAX, _bat.chargeTime + dt);
    _bat.charge = Math.max(0, Math.min(1, (_bat.chargeTime - BAT_CHARGE_MIN) / (BAT_CHARGE_MAX - BAT_CHARGE_MIN)));
    _bat.windup = _bat.chargeTime <= BAT_CHARGE_MIN ? (_bat.chargeTime / BAT_CHARGE_MIN) * 0.45 : (0.45 + 0.55 * _bat.charge);
    if (_bat.charge >= 1 && _bat.fullPulse === 0) {
      _bat.fullPulse = 1;
      flashEdge('rgba(250, 204, 21, 0.20)');
    }
  } else if (_bat.sawHeld) {
    releaseBatSwing();
  } else {
    _bat.grace -= dt;
    if (_bat.grace <= 0) releaseBatSwing();
  }
  updateBatChargeHud();
}

// REALISTIC_CHARGE_PUNCH_V1
const PUNCH_CHARGE_MIN = 0.14;
const PUNCH_CHARGE_MAX = 0.85;
const PUNCH_QUICK_DUR = 0.34;
const PUNCH_MAX_DUR = 0.56;
const _punch = {
  charging: false,
  chargeTime: 0,
  charge: 0,
  windup: 0,
  sawHeld: false,
  grace: 0,
  hand: 0, // 0 = right cross/haymaker, 1 = left jab/power hook
  swingActive: false,
  swingHand: 0,
  swingStartWindup: 0,
  swingPower: 0,
  fullPulse: 0,
  guardTimer: 0,
  guardBlend: 0,
  hipDrop: 0,
  camRoll: 0,
  camPitch: 0,
  kickApplied: false,
  hudWrap: null,
  hudFill: null,
  listenersBound: false
};
const _punchFpOut = {
  rdx: 0, rdy: 0, rdz: 0, rrx: 0, rry: 0, rrz: 0,
  ldx: 0, ldy: 0, ldz: 0, lrx: 0, lry: 0, lrz: 0,
  camRoll: 0
};
const _punchPoseA = {
  rdx: 0, rdy: 0, rdz: 0, rrx: 0, rry: 0, rrz: 0,
  ldx: 0, ldy: 0, ldz: 0, lrx: 0, lry: 0, lrz: 0,
  camRoll: 0
};
const _punchPoseB = {
  rdx: 0, rdy: 0, rdz: 0, rrx: 0, rry: 0, rrz: 0,
  ldx: 0, ldy: 0, ldz: 0, lrx: 0, lry: 0, lrz: 0,
  camRoll: 0
};
const _punchTpA = {
  ty: 0, tx: 0, hy: 0, hipDrop: 0,
  arx: 0, ary: 0, arz: 0, erx: 0,
  alx: 0, aly: 0, alz: 0, elx: 0
};
const _punchTpB = {
  ty: 0, tx: 0, hy: 0, hipDrop: 0,
  arx: 0, ary: 0, arz: 0, erx: 0,
  alx: 0, aly: 0, alz: 0, elx: 0
};
const _punchTpOut = {
  ty: 0, tx: 0, hy: 0, hipDrop: 0,
  arx: 0, ary: 0, arz: 0, erx: 0,
  alx: 0, aly: 0, alz: 0, elx: 0
};

function _punchMix(a, b, u) { return a + (b - a) * u; }
function _punchSmooth(t) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}
function _punchEaseIn(t) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * u;
}
function _punchEaseOut(t) {
  const u = 1 - Math.max(0, Math.min(1, t));
  return 1 - u * u * u;
}
function _punchEaseOutBack(t) {
  const u = Math.max(0, Math.min(1, t));
  const c1 = 1.45, c3 = c1 + 1;
  return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
}

function _punchFpSetGuard(o, g = 1) {
  o.rdx = -0.055 * g; o.rdy = 0.045 * g; o.rdz = -0.02 * g;
  o.rrx = 0.22 * g; o.rry = 0.14 * g; o.rrz = 0.16 * g;
  o.ldx = 0.065 * g; o.ldy = 0.055 * g; o.ldz = -0.075 * g;
  o.lrx = 0.24 * g; o.lry = -0.14 * g; o.lrz = -0.18 * g;
  o.camRoll = 0;
}
function _punchFpSetWindup(o, hand, w) {
  if (hand === 0) {
    // Right power cross/haymaker coil + left lead guard raises to chin
    o.rdx = 0.095 * w; o.rdy = -0.025 * w; o.rdz = 0.18 * w;
    o.rrx = 0.12 * w; o.rry = -0.34 * w; o.rrz = -0.28 * w;
    o.ldx = 0.10 * w; o.ldy = 0.085 * w; o.ldz = -0.09 * w;
    o.lrx = 0.30 * w; o.lry = -0.20 * w; o.lrz = -0.26 * w;
    o.camRoll = -0.028 * w;
  } else {
    // Left jab/shovel hook coil + right temple guard
    o.ldx = -0.095 * w; o.ldy = -0.015 * w; o.ldz = 0.16 * w;
    o.lrx = 0.12 * w; o.lry = 0.36 * w; o.lrz = 0.28 * w;
    o.rdx = -0.10 * w; o.rdy = 0.09 * w; o.rdz = -0.04 * w;
    o.rrx = 0.32 * w; o.rry = 0.20 * w; o.rrz = 0.24 * w;
    o.camRoll = 0.028 * w;
  }
}
function _punchFpSetImpact(o, hand, p) {
  if (hand === 0) {
    // Straight cross at low charge blending into sweeping right hook/haymaker at high charge
    o.rdx = -0.22 - 0.09 * p; o.rdy = 0.068 + 0.028 * p; o.rdz = -0.57 - 0.09 * p;
    o.rrx = 0.18 + 0.05 * p; o.rry = 0.56 + 0.34 * p; o.rrz = 0.80 + 0.38 * p;
    // Left off-hand snaps back/tight to jaw and ribs for torque
    o.ldx = 0.11; o.ldy = 0.045 - 0.035 * p; o.ldz = 0.09 + 0.07 * p;
    o.lrx = 0.24; o.lry = -0.20; o.lrz = -0.26;
    o.camRoll = 0.024 + 0.022 * p;
  } else {
    // Snappy straight jab at low charge blending into whipping left power hook
    o.ldx = 0.21 + 0.09 * p; o.ldy = 0.064 + 0.026 * p; o.ldz = -0.58 - 0.07 * p;
    o.lrx = 0.16 + 0.05 * p; o.lry = -0.50 - 0.36 * p; o.lrz = -0.74 - 0.42 * p;
    // Right off-hand glued tightly beside jaw
    o.rdx = -0.10; o.rdy = 0.08; o.rdz = 0.05 + 0.05 * p;
    o.rrx = 0.30; o.rry = 0.22; o.rrz = 0.28;
    o.camRoll = -(0.020 + 0.022 * p);
  }
}
function _punchFpSetFollow(o, hand, p) {
  _punchFpSetImpact(o, hand, p);
  const k = 0.65 + 0.55 * p;
  if (hand === 0) {
    o.rdx -= 0.055 * k;
    o.rdy += 0.015;
    o.rdz += 0.06 * k;
    o.rry += 0.18 * k;
    o.rrz += 0.14 * k;
    o.ldz += 0.04 * k;
    o.camRoll += 0.014 * k;
  } else {
    o.ldx += 0.055 * k;
    o.ldy += 0.015;
    o.ldz += 0.06 * k;
    o.lry -= 0.18 * k;
    o.lrz -= 0.14 * k;
    o.rdz += 0.03 * k;
    o.camRoll -= 0.014 * k;
  }
}
function _punchFpLerp(out, a, b, u) {
  out.rdx = _punchMix(a.rdx, b.rdx, u); out.rdy = _punchMix(a.rdy, b.rdy, u); out.rdz = _punchMix(a.rdz, b.rdz, u);
  out.rrx = _punchMix(a.rrx, b.rrx, u); out.rry = _punchMix(a.rry, b.rry, u); out.rrz = _punchMix(a.rrz, b.rrz, u);
  out.ldx = _punchMix(a.ldx, b.ldx, u); out.ldy = _punchMix(a.ldy, b.ldy, u); out.ldz = _punchMix(a.ldz, b.ldz, u);
  out.lrx = _punchMix(a.lrx, b.lrx, u); out.lry = _punchMix(a.lry, b.lry, u); out.lrz = _punchMix(a.lrz, b.lrz, u);
  out.camRoll = _punchMix(a.camRoll, b.camRoll, u);
}

function _evalPunchFpPose(out, elapsed) {
  const g = _punch.guardBlend;
  if (_punch.charging) {
    _punchFpSetGuard(_punchPoseA, Math.max(g, 0.35));
    _punchFpSetWindup(_punchPoseB, _punch.hand, _punch.windup);
    _punchFpLerp(out, _punchPoseA, _punchPoseB, _punchEaseOut(Math.min(1, _punch.windup * 1.15)));
    if (_punch.charge > 0.28) {
      const trem = (_punch.charge - 0.28) / 0.72;
      const sx = Math.sin(elapsed * 51) * 0.0045 * trem;
      const sy = Math.cos(elapsed * 57) * 0.0042 * trem;
      const sr = Math.sin(elapsed * 43) * 0.018 * trem;
      if (_punch.hand === 0) { out.rdx += sx; out.rdy += sy; out.rrz += sr; }
      else { out.ldx += sx; out.ldy += sy; out.lrz += sr; }
    }
    return true;
  }
  if (_punch.swingActive && player.attackTimer > 0) {
    const t = Math.max(0, Math.min(1, 1 - player.attackTimer / Math.max(0.001, player.attackDuration)));
    const h = _punch.swingHand;
    const p = _punch.swingPower;
    const sw = _punch.swingStartWindup;
    if (sw > 0.14) {
      if (t < 0.16) {
        _punchFpSetWindup(_punchPoseA, h, sw);
        _punchFpSetImpact(_punchPoseB, h, p);
        _punchFpLerp(out, _punchPoseA, _punchPoseB, _punchEaseIn(t / 0.16));
      } else if (t < 0.28) {
        _punchFpSetImpact(_punchPoseA, h, p);
        _punchFpSetFollow(_punchPoseB, h, p);
        _punchFpLerp(out, _punchPoseA, _punchPoseB, _punchEaseOut((t - 0.16) / 0.12));
      } else if (t < 0.40) {
        _punchFpSetFollow(out, h, p);
      } else {
        _punchFpSetFollow(_punchPoseA, h, p);
        _punchFpSetGuard(_punchPoseB, 1);
        _punchFpLerp(out, _punchPoseA, _punchPoseB, _punchSmooth((t - 0.40) / 0.60));
        const arc = Math.sin(((t - 0.40) / 0.60) * Math.PI);
        if (h === 0) out.rdy -= 0.03 * arc;
        else out.ldy -= 0.03 * arc;
      }
    } else {
      if (t < 0.16) {
        _punchFpSetGuard(_punchPoseA, Math.max(0.4, g));
        _punchFpSetWindup(_punchPoseB, h, 0.44);
        _punchFpLerp(out, _punchPoseA, _punchPoseB, _punchEaseOut(t / 0.16));
      } else if (t < 0.30) {
        _punchFpSetWindup(_punchPoseA, h, 0.44);
        _punchFpSetImpact(_punchPoseB, h, 0);
        _punchFpLerp(out, _punchPoseA, _punchPoseB, _punchEaseIn((t - 0.16) / 0.14));
      } else if (t < 0.41) {
        _punchFpSetImpact(_punchPoseA, h, 0);
        _punchFpSetFollow(_punchPoseB, h, 0);
        _punchFpLerp(out, _punchPoseA, _punchPoseB, _punchEaseOut((t - 0.30) / 0.11));
      } else {
        _punchFpSetFollow(_punchPoseA, h, 0);
        _punchFpSetGuard(_punchPoseB, 1);
        _punchFpLerp(out, _punchPoseA, _punchPoseB, _punchEaseOutBack((t - 0.41) / 0.59));
        const arc = Math.sin(((t - 0.41) / 0.59) * Math.PI);
        if (h === 0) out.rdy -= 0.025 * arc;
        else out.ldy -= 0.025 * arc;
      }
    }
    return true;
  }
  if (g > 0.005) {
    _punchFpSetGuard(out, g);
    return true;
  }
  return false;
}

function _punchTpSetGuard(o, g = 1) {
  o.ty = -0.10 * g; o.tx = -0.05 * g; o.hy = 0.08 * g; o.hipDrop = 0.025 * g;
  o.arx = 1.02 * g; o.ary = 0.12 * g; o.arz = -0.18 * g; o.erx = 1.28 * g;
  o.alx = 1.12 * g; o.aly = -0.12 * g; o.alz = 0.18 * g; o.elx = 1.16 * g;
}
function _punchTpSetWindup(o, hand, w) {
  if (hand === 0) {
    o.ty = -0.58 * w; o.tx = 0.05 * w; o.hy = 0.48 * w; o.hipDrop = 0.065 * w;
    o.arx = -0.18 * w; o.ary = -0.26 * w; o.arz = 0.42 * w; o.erx = 1.52 * w;
    o.alx = 1.12 * w; o.aly = -0.10 * w; o.alz = 0.26 * w; o.elx = 1.28 * w;
  } else {
    o.ty = 0.54 * w; o.tx = 0.04 * w; o.hy = -0.44 * w; o.hipDrop = 0.06 * w;
    o.alx = -0.16 * w; o.aly = 0.26 * w; o.alz = -0.42 * w; o.elx = 1.50 * w;
    o.arx = 1.10 * w; o.ary = 0.10 * w; o.arz = -0.26 * w; o.erx = 1.32 * w;
  }
}
function _punchTpSetImpact(o, hand, p) {
  if (hand === 0) {
    o.ty = 0.52 + 0.26 * p; o.tx = -0.10 - 0.09 * p; o.hy = -0.42 - 0.20 * p; o.hipDrop = 0.05 + 0.03 * p;
    o.arx = 1.56; o.ary = 0.12 + 0.14 * p; o.arz = _punchMix(-0.14, -0.52, p); o.erx = _punchMix(0.08, 0.72, p);
    o.alx = _punchMix(0.88, 0.22, p); o.aly = 0; o.alz = 0.30; o.elx = 1.44;
  } else {
    o.ty = -(0.46 + 0.28 * p); o.tx = -0.09 - 0.08 * p; o.hy = 0.38 + 0.22 * p; o.hipDrop = 0.045 + 0.03 * p;
    o.alx = 1.58; o.aly = -0.12 - 0.14 * p; o.alz = _punchMix(0.14, 0.54, p); o.elx = _punchMix(0.08, 0.76, p);
    o.arx = _punchMix(0.95, 0.32, p); o.ary = 0; o.arz = -0.28; o.erx = 1.40;
  }
}
function _punchTpSetFollow(o, hand, p) {
  _punchTpSetImpact(o, hand, p);
  const k = 0.4 + 0.6 * p;
  if (hand === 0) {
    o.ty += 0.16 * k; o.hy -= 0.12 * k; o.arz -= 0.22 * k; o.erx += 0.20 * k;
  } else {
    o.ty -= 0.16 * k; o.hy += 0.12 * k; o.alz += 0.22 * k; o.elx += 0.20 * k;
  }
}
function _punchTpLerp(out, a, b, u) {
  out.ty = _punchMix(a.ty, b.ty, u); out.tx = _punchMix(a.tx, b.tx, u); out.hy = _punchMix(a.hy, b.hy, u);
  out.hipDrop = _punchMix(a.hipDrop, b.hipDrop, u);
  out.arx = _punchMix(a.arx, b.arx, u); out.ary = _punchMix(a.ary, b.ary, u); out.arz = _punchMix(a.arz, b.arz, u);
  out.erx = _punchMix(a.erx, b.erx, u);
  out.alx = _punchMix(a.alx, b.alx, u); out.aly = _punchMix(a.aly, b.aly, u); out.alz = _punchMix(a.alz, b.alz, u);
  out.elx = _punchMix(a.elx, b.elx, u);
}

function _evalPunchTpPose(elapsed) {
  const o = _punchTpOut;
  const g = _punch.guardBlend;
  if (_punch.charging) {
    _punchTpSetGuard(_punchTpA, Math.max(g, 0.3));
    _punchTpSetWindup(_punchTpB, _punch.hand, _punch.windup);
    _punchTpLerp(o, _punchTpA, _punchTpB, _punchEaseOut(Math.min(1, _punch.windup * 1.15)));
    if (_punch.charge > 0.3) {
      const tr = ((_punch.charge - 0.3) / 0.7) * Math.sin(elapsed * 46) * 0.04;
      o.ty += tr;
      if (_punch.hand === 0) o.arx += tr;
      else o.alx += tr;
    }
    return o;
  }
  if (_punch.swingActive && player.attackTimer > 0) {
    const t = Math.max(0, Math.min(1, 1 - player.attackTimer / Math.max(0.001, player.attackDuration)));
    const h = _punch.swingHand;
    const p = _punch.swingPower;
    const sw = _punch.swingStartWindup;
    if (sw > 0.14) {
      if (t < 0.16) {
        _punchTpSetWindup(_punchTpA, h, sw);
        _punchTpSetImpact(_punchTpB, h, p);
        _punchTpLerp(o, _punchTpA, _punchTpB, _punchEaseIn(t / 0.16));
      } else if (t < 0.28) {
        _punchTpSetImpact(_punchTpA, h, p);
        _punchTpSetFollow(_punchTpB, h, p);
        _punchTpLerp(o, _punchTpA, _punchTpB, _punchEaseOut((t - 0.16) / 0.12));
      } else if (t < 0.40) {
        _punchTpSetFollow(o, h, p);
      } else {
        _punchTpSetFollow(_punchTpA, h, p);
        _punchTpSetGuard(_punchTpB, 1);
        _punchTpLerp(o, _punchTpA, _punchTpB, _punchSmooth((t - 0.40) / 0.60));
      }
    } else {
      if (t < 0.16) {
        _punchTpSetGuard(_punchTpA, Math.max(0.4, g));
        _punchTpSetWindup(_punchTpB, h, 0.45);
        _punchTpLerp(o, _punchTpA, _punchTpB, _punchEaseOut(t / 0.16));
      } else if (t < 0.30) {
        _punchTpSetWindup(_punchTpA, h, 0.45);
        _punchTpSetImpact(_punchTpB, h, 0);
        _punchTpLerp(o, _punchTpA, _punchTpB, _punchEaseIn((t - 0.16) / 0.14));
      } else if (t < 0.41) {
        _punchTpSetImpact(_punchTpA, h, 0);
        _punchTpSetFollow(_punchTpB, h, 0);
        _punchTpLerp(o, _punchTpA, _punchTpB, _punchEaseOut((t - 0.30) / 0.11));
      } else {
        _punchTpSetFollow(_punchTpA, h, 0);
        _punchTpSetGuard(_punchTpB, 1);
        _punchTpLerp(o, _punchTpA, _punchTpB, _punchSmooth((t - 0.41) / 0.59));
      }
    }
    return o;
  }
  _punchTpSetGuard(o, g);
  return o;
}

function ensurePunchChargeHud() {
  if (_punch.hudWrap || typeof document === 'undefined') return;
  const wrap = document.createElement('div');
  wrap.id = 'punch-charge-hud';
  wrap.style.cssText = 'position:fixed;left:50%;top:calc(50% + 26px);transform:translateX(-50%);width:84px;height:6px;background:rgba(15,23,42,0.72);border:1px solid rgba(255,255,255,0.28);border-radius:999px;overflow:hidden;pointer-events:none;z-index:60;display:none;box-shadow:0 2px 6px rgba(0,0,0,0.45);';
  const fill = document.createElement('div');
  fill.style.cssText = 'height:100%;width:0%;background:#facc15;border-radius:999px;';
  wrap.appendChild(fill);
  (document.body || document.documentElement).appendChild(wrap);
  _punch.hudWrap = wrap;
  _punch.hudFill = fill;
}

function updatePunchChargeHud() {
  if (!_punch.charging) {
    if (_punch.hudWrap && _punch.hudWrap.style.display !== 'none') _punch.hudWrap.style.display = 'none';
    return;
  }
  ensurePunchChargeHud();
  if (!_punch.hudWrap || !_punch.hudFill) return;
  if (_punch.chargeTime < 0.07) {
    if (_punch.hudWrap.style.display !== 'none') _punch.hudWrap.style.display = 'none';
    return;
  }
  _punch.hudWrap.style.display = 'block';
  const pct = Math.max(4, Math.min(100, Math.round((_punch.charge > 0 ? _punch.charge : _punch.windup * 0.22) * 100)));
  _punch.hudFill.style.width = pct + '%';
  const c = _punch.charge;
  _punch.hudFill.style.background = c >= 0.99 ? 'linear-gradient(90deg,#f97316,#ef4444,#fef08a)' : c > 0.5 ? '#f97316' : '#facc15';
  _punch.hudWrap.style.boxShadow = c >= 0.99 ? '0 0 12px rgba(249,115,22,0.85)' : '0 2px 6px rgba(0,0,0,0.45)';
}

function cancelPunchCharge() {
  _punch.charging = false;
  _punch.chargeTime = 0;
  _punch.charge = 0;
  _punch.windup = 0;
  _punch.sawHeld = false;
  _punch.grace = 0;
  _punch.fullPulse = 0;
  updatePunchChargeHud();
}

function releasePunchSwing() {
  if (!_punch.charging) return;
  const w = RIGHT_WEAPONS[gameState.activeRightWeapon] || RIGHT_WEAPONS.fists;
  if (w.id !== 'fists' || gameState.inCar || meteorDrop.active || legBreak.active || cinematicRespawnActive || gameState.weaponWheelOpen || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen || swimState.active || player.mantle.active || player.ragdoll || climb.on) {
    cancelPunchCharge();
    return;
  }
  const hadWindup = _punch.sawHeld && _punch.chargeTime >= PUNCH_CHARGE_MIN;
  const power = hadWindup ? _punch.charge : 0;
  const startWindup = _punch.sawHeld ? _punch.windup : 0;
  const hand = _punch.hand;
  const baseCd = Number.isFinite(w.cooldown) ? w.cooldown : 0.38;
  const dur = Math.max(baseCd * (hadWindup ? (0.95 + power * 0.32) : 0.88), hadWindup ? (PUNCH_QUICK_DUR + (PUNCH_MAX_DUR - PUNCH_QUICK_DUR) * power) : PUNCH_QUICK_DUR);
  cancelPunchCharge();
  _punch.swingActive = true;
  _punch.swingHand = hand;
  _punch.swingStartWindup = startWindup;
  _punch.swingPower = power;
  _punch.kickApplied = false;
  _punch.guardTimer = 1.65;
  player.punchCombo = hand;
  player.attackDuration = dur;
  player.attackTimer = dur;
  player.hitApplied = false;
  meleeImpact = null;
  player._punchChargePower = power;
  if (player.grounded && !player.crouching && !legBreak.active) {
    const fwdX = -Math.sin(player.yaw);
    const fwdZ = -Math.cos(player.yaw);
    const lunge = 1.0 + power * 2.5;
    player.pvx = (player.pvx || 0) + fwdX * lunge;
    player.pvz = (player.pvz || 0) + fwdZ * lunge;
  }
  pendingPunchSound = true;
}

function bindPunchListeners() {
  if (_punch.listenersBound || typeof window === 'undefined') return;
  _punch.listenersBound = true;
  const onUp = (e) => {
    if (e.button === 0 && _punch.charging) releasePunchSwing();
  };
  window.addEventListener('pointerup', onUp);
  window.addEventListener('mouseup', onUp);
  window.addEventListener('blur', () => { if (_punch.charging) cancelPunchCharge(); });
}

function updatePunchChargeState(dt) {
  const w = RIGHT_WEAPONS[gameState.activeRightWeapon];
  const isFists = !w || w.id === 'fists';
  if (!isFists) {
    if (_punch.charging) cancelPunchCharge();
    if (_punch.swingActive) {
      _punch.swingActive = false;
      _punch.swingStartWindup = 0;
      _punch.swingPower = 0;
      player._punchChargePower = 0;
    }
    _punch.guardTimer = 0;
    _punch.guardBlend = 0;
    _punch.hipDrop = 0;
    _punch.camRoll *= Math.exp(-14 * Math.min(0.1, dt || 0.016));
    _punch.camPitch *= Math.exp(-14 * Math.min(0.1, dt || 0.016));
    if (Math.abs(_punch.camRoll) < 0.0005) _punch.camRoll = 0;
    if (Math.abs(_punch.camPitch) < 0.0005) _punch.camPitch = 0;
    return;
  }
  const blocked = gameState.inCar || meteorDrop.active || legBreak.active || cinematicRespawnActive || gameState.weaponWheelOpen || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen || swimState.active || player.mantle.active || player.ragdoll || climb.on || gameState.isAiming;
  if (_punch.charging) {
    if (blocked) {
      cancelPunchCharge();
    } else if (inputState.isPrimaryFireHeld) {
      _punch.sawHeld = true;
      _punch.chargeTime = Math.min(PUNCH_CHARGE_MAX, _punch.chargeTime + dt);
      _punch.charge = Math.max(0, Math.min(1, (_punch.chargeTime - PUNCH_CHARGE_MIN) / (PUNCH_CHARGE_MAX - PUNCH_CHARGE_MIN)));
      _punch.windup = _punch.chargeTime <= PUNCH_CHARGE_MIN
        ? (_punch.chargeTime / PUNCH_CHARGE_MIN) * 0.42
        : (0.42 + 0.58 * _punch.charge);
      _punch.guardTimer = Math.max(_punch.guardTimer, 0.8);
      if (_punch.charge >= 1 && _punch.fullPulse === 0) {
        _punch.fullPulse = 1;
        flashEdge('rgba(250, 204, 21, 0.22)');
        sfx.playAt('charge', player, 0.31);
      }
    } else if (_punch.sawHeld) {
      releasePunchSwing();
    } else {
      _punch.grace -= dt;
      if (_punch.grace <= 0) releasePunchSwing();
    }
    updatePunchChargeHud();
  } else {
    updatePunchChargeHud();
    if (blocked) {
      _punch.guardTimer = 0;
    } else if (_punch.guardTimer > 0 && !_punch.swingActive) {
      _punch.guardTimer = Math.max(0, _punch.guardTimer - dt);
    }
  }
  const targetGuard = (!blocked && (_punch.charging || _punch.swingActive || _punch.guardTimer > 0.35)) ? 1
    : (!blocked && _punch.guardTimer > 0) ? (_punch.guardTimer / 0.35) : 0;
  _punch.guardBlend += (targetGuard - _punch.guardBlend) * Math.min(1, (dt || 0.016) * (targetGuard > _punch.guardBlend ? 16 : 6.5));
  if (_punch.guardBlend < 0.002 && targetGuard === 0) _punch.guardBlend = 0;
  const decay = Math.exp(-13 * Math.min(0.1, dt || 0.016));
  if (!_punch.charging && !_punch.swingActive) {
    _punch.camRoll *= decay;
    if (Math.abs(_punch.camRoll) < 0.0005) _punch.camRoll = 0;
  }
  _punch.camPitch *= decay;
  if (Math.abs(_punch.camPitch) < 0.0005) _punch.camPitch = 0;
  if (!_punch.charging && !_punch.swingActive) {
    _punch.hipDrop = _punch.guardBlend * 0.02;
  }
}

export function triggerRightHandAttack() {
  if (gameState.inCar || player.attackTimer > 0 || meteorDrop.active || legBreak.active || player.mantle.active || player.ragdoll || climb.on) return;
  const w = RIGHT_WEAPONS[gameState.activeRightWeapon] || RIGHT_WEAPONS.fists;
  if (w.id === 'dynamite') {
    if (placeProp()) sfx.uiClick();
    return;
  }
  if (!w.isRanged && tryCollectStoreStock()) return;
  if (isChargedMeleeWeapon(w)) {
    if (swimState.active || player.mantle.active || player.ragdoll) return;
    bindBatListeners();
    if (_bat.charging) return;
    _bat.charging = true;
    _bat.chargeTime = 0;
    _bat.charge = 0;
    _bat.windup = 0;
    _bat.sawHeld = Boolean(inputState.isPrimaryFireHeld);
    _bat.grace = 0.08;
    _bat.fullPulse = 0;
    updateBatChargeHud();
    return;
  }
  if (w.id === 'fists') {
    if (swimState.active || player.mantle.active || player.ragdoll) return;
    bindPunchListeners();
    if (_punch.charging) return;
    _punch.charging = true;
    _punch.chargeTime = 0;
    _punch.charge = 0;
    _punch.windup = 0;
    _punch.sawHeld = Boolean(inputState.isPrimaryFireHeld);
    _punch.grace = 0.10;
    _punch.fullPulse = 0;
    _punch.hand = ((player.punchCombo ?? 1) + 1) % 2;
    _punch.guardTimer = Math.max(_punch.guardTimer, 0.8);
    updatePunchChargeHud();
    return;
  }
  if(w.id==='relay')return;
  const follow=w.id==='switchback' && player.combo>0 && player.combo<.48;
  player.follow=follow;
  if(w.id==='switchback'){
    player.combo=follow?0:.86;
    sfx.playAt('swingFast', player, 0.52, follow ? 1.21 : 0.88);
  }
  player.attackDuration=player.attackTimer=follow?.49:w.cooldown;
  player.hitApplied = false;
  meleeImpact = null;
  if (w.isRanged) {
    if (w.id === 'rpg') fireRocket();
    else if (w.id === 'hotdog_shooter') fireBallisticWiener();
    player.hitApplied = true;
  } else {
    sfx.swing();
  }
}

// Collision is evaluated from the animated hand and weapon, once per frame.
let meleeImpact = null;
const previousMelee = new Map();
let lastMeleeView = null;
const lastMeleeOrigin = new THREE.Vector3();
const meleeSampleCache = new WeakMap();

function meleeTargetBoxes() {
  const targets = meleeVehicleBoxes(player.x, player.z);
  const kingpinTarget = hooks.kingpinTarget?.();
  for (const target of [...npcs.filter(n => n.spawned && !n.asleep), ...AO.cops, ...(hooks.arenaTargets?.() || []), ...(kingpinTarget ? [kingpinTarget] : [])]) {
    if (Math.hypot(target.x-player.x, target.z-player.z) > 4) continue;
    const y = target.y ?? target.mesh?.position.y ?? player.y;
    targets.push({
      minX: target.x-.29, maxX: target.x+.29, minY: y, maxY: y+1.75,
      minZ: target.z-.29, maxZ: target.z+.29, target
    });
  }
  for (const animal of [...bears, ...deer, ...tigers]) {
    if (!animal.spawned || animal.state === 'dead' || Math.hypot(animal.x-player.x, animal.z-player.z)>4) continue;
    const bear = animal.kind === 'bear';
    const tiger = animal.kind === 'tiger';
    const width = tiger ? .37 : bear ? .48 : .28, length = tiger ? 1.35 : bear ? 1.18 : .86;
    targets.push({ animal, frame: animal, minX: -width, maxX: width,
      minY: animal.y, maxY: animal.y+(bear ? 1.48 : 1.6), minZ: -length, maxZ: length });
  }
  for (const rat of rats) {
    if (rat.dead || Math.hypot(rat.x-player.x, rat.z-player.z)>4) continue;
    const y = rat.mesh.position.y;
    targets.push({ rat, minX:rat.x-.16, maxX:rat.x+.16, minY:y-.1, maxY:y+.21,
      minZ:rat.z-.22, maxZ:rat.z+.22 });
  }
  for (const remote of hooks.mpMeleeTargets()) {
    if (Math.hypot(remote.x-player.x, remote.z-player.z)>4) continue;
    targets.push({ remote, minX:remote.x-.29, maxX:remote.x+.29, minY:remote.y,
      maxY:remote.y+1.75, minZ:remote.z-.29, maxZ:remote.z+.29 });
  }
  for (const remote of hooks.mpTargets()) {
    if (remote.inCar || Math.hypot(remote.x-player.x, remote.z-player.z)>4) continue;
    const radius = remote.radius || .3;
    targets.push({ remotePlayer:remote, minX:remote.x-radius,maxX:remote.x+radius,minY:remote.y,
      maxY:remote.y+remote.height,minZ:remote.z-radius,maxZ:remote.z+radius });
  }
  return targets;
}

export function evaluateMeleeHit(hit) {
  if (!hit || player.hitApplied) return;
  const w = RIGHT_WEAPONS[gameState.activeRightWeapon] || RIGHT_WEAPONS.fists;
  if (w.isRanged) return;
  if (w.id === 'fists' && pendingPunchSound) {
    pendingPunchSound = false;
    playPunchSfx();
  }
  player.hitApplied = true;
  const charge = (w.id === 'bat' || w.id === 'machete') ? player._batChargePower || 0 : w.id === 'fists' ? player._punchChargePower || 0 : 0;
  const damage = gameState.gorillaForm && w.id==='fists' ? Math.round(w.damage*(2.5+charge*3)) : w.id === 'switchback' && player.follow ? 44 :
    Math.round(w.damage * (1 + charge * (w.id === 'fists' ? 1.25 : 1.35)));
  const box = hit.box;
  const guest = hooks.mpIsGuest();
  if (box.animal) {
    damageWildlife(box.animal, damage, player.yaw + Math.PI);
    return;
  }
  if (box.rat) {
    const i = rats.indexOf(box.rat);
    if (guest) hooks.mpWorldEvent({ t: 'rat_hit', i });
    else {
      killRat(box.rat);
      hooks.mpWorldEvent({ t: 'rat_dead', i });
    }
    return;
  }
  if (box.remote) {
    hooks.mpWorldEvent({ t:'cop_hit', netId:box.remote.netId, a:damage });
    sfx.hit();
    return;
  }
  if (box.remotePlayer) {
    hooks.mpHitPlayer(box.remotePlayer.id, damage, w.name.toUpperCase());
    sfx.hit();
    return;
  }
  if (box.vehicle) {
    if (gameState.gorillaForm && w.id==='fists') hooks.vehicleBlast(player,box.vehicle,0);
    damageVehicle(box.vehicle, damage, hit.point);
    sfx.hit();
    return;
  }
  if (box.target) {
    if (box.target.kind==='infected') hooks.mpWorldEvent({t:'arena_melee',enemy:box.target.id,amount:damage});
    else if (box.target.kingpin) hooks.damageKingpin?.(damage, w.id === 'fists');
    else if (AO.cops.includes(box.target)) hurtCop(box.target, damage);
    else damageNpc(box.target, damage, player.yaw + Math.PI);
    sfx.hit();
    return;
  }
  const crate = smashableCrates.find(c => c.box === box);
  if (crate) {
    sfx.hit();
    spawnParticles(crate.x, crate.y+.55, crate.z, 0xd97706, 10, 5);
    if (guest) hooks.mpWorldEvent({ t: 'crate_hit', netId: crate.netId, a: damage });
    else {
      crate.hp -= damage;
      if (crate.hp <= 0) {
        sfx.smash();
        const loot = destroyCrate(crate, true);
        hooks.mpWorldEvent({ t: 'crate_dead', netId: crate.netId, x: crate.x, y: crate.y, z: crate.z,
          loot: loot ? {netId: loot.netId, type: loot.type, id: loot.id, x: loot.x, y: loot.y, z: loot.z} : null });
        pushFeed('CRATE SMASHED!', 'border-l-amber-400');
      }
    }
    return;
  }
  const barrel = hazardBarrels.find(b => b.box === box);
  if (barrel) {
    if (guest) hooks.mpWorldEvent({ t: 'barrel_hit', netId: barrel.netId, a: 999 });
    else detonateBarrel(barrel);
    return;
  }
  const lamp = lampPosts.find(l => l.boxRef === box && l.state === 'standing');
  if (lamp && w.id !== 'fists') {
    if (guest) hooks.mpWorldEvent({t:'lamp_hit', i:lampPosts.indexOf(lamp), yaw:player.yaw, speed:8});
    else knockOverLamppost(lamp, player.yaw, 8);
    return;
  }
  if (box.tag === 'window_glass') {
    const origin = hit.from;
    const delta = hit.point.clone().sub(origin);
    if (delta.lengthSq() > 1e-6) hitWindow(origin, delta.clone().normalize(), delta.length()+hit.radius+.1, w.id === 'bat');
  }
  sfx.hit();
  spawnParticles(hit.point.x, hit.point.y, hit.point.z, 0xbdb8b0, 4, 2);
}

function constrainMeleePose(pivot, object, fist, active, dt, targets) {
  if (!object) return;
  let samples = meleeSampleCache.get(object);
  if (!samples) {
    samples = meleeSamples(object, fist && !gameState.thirdPerson);
    meleeSampleCache.set(object, samples);
  }
  const previous = previousMelee.get(pivot);
  const same = previous?.object === object;
  const pose = { object, position: pivot.position.clone(), rotation: pivot.quaternion.clone() };
  if (active && meleeImpact?.pivot === pivot) {
    meleeImpact.time += dt;
    const recovery = THREE.MathUtils.smoothstep(meleeImpact.time, .075, .24);
    pivot.position.copy(meleeImpact.position).lerp(pose.position, recovery);
    pivot.quaternion.copy(meleeImpact.rotation).slerp(pose.rotation, recovery);
  }
  object.updateWorldMatrix(true, false);
  let points = samples.map(sample => object.localToWorld(sample.point.clone()));
  let hit = null;
  if (same) {
    const position = object.getWorldPosition(new THREE.Vector3());
    const rotation = object.getWorldQuaternion(new THREE.Quaternion());
    const scale = object.getWorldScale(new THREE.Vector3());
    // Subdivide large angular changes, so a rotating blade cannot skip a
    // thin obstacle between the arcs traced by its base and tip.
    const steps = Math.max(1, Math.ceil(previous.worldRotation.angleTo(rotation) / .12));
    let last = previous.points;
    for (let step = 1; step <= steps; step++) {
      const t = step / steps;
      const p = previous.worldPosition.clone().lerp(position, t);
      const q = previous.worldRotation.clone().slerp(rotation, t);
      const next = step === steps ? points : samples.map(sample =>
        sample.point.clone().multiply(scale).applyQuaternion(q).add(p));
      for (let i = 0; i < next.length; i++) {
        const result = traceMelee(last[i], next[i], samples[i].radius, targets, true);
        if (result) {
          result.fraction = (step-1+result.fraction)/steps;
          if (!hit || result.fraction < hit.fraction) hit = result;
        }
      }
      if (hit) break;
      last = next;
    }
    if (hit) {
      const t = Math.max(0, hit.fraction - .025);
      pivot.position.lerp(previous.position, 1-t);
      pivot.quaternion.slerp(previous.rotation, 1-t);
    }
  }
  // The player may have moved or turned while the arm was held against a
  // surface. Check the complete current weapon from the body as well.
  object.updateWorldMatrix(true, false);
  const anchor = new THREE.Vector3(player.x, player.y + (player.crouching ? .98 : 1.42), player.z);
  for (let pass = 0; pass < 3; pass++) {
    let correction = new THREE.Vector3();
    for (const sample of samples) {
      const end = object.localToWorld(sample.point.clone());
      const result = traceMelee(anchor, end, sample.radius, targets);
      if (!result) continue;
      if (!hit) hit = result;
      const offset = anchor.clone().lerp(end, Math.max(0, result.fraction-.035)).sub(end);
      if (offset.lengthSq() > correction.lengthSq()) correction = offset;
    }
    if (correction.lengthSq() < 1e-8) break;
    const world = pivot.getWorldPosition(new THREE.Vector3()).add(correction);
    pivot.position.copy(pivot.parent.worldToLocal(world));
    object.updateWorldMatrix(true, false);
  }
  if (active && hit && !player.hitApplied) {
    evaluateMeleeHit(hit);
    meleeImpact = { pivot, position: pivot.position.clone(), rotation: pivot.quaternion.clone(), time: 0 };
    // A small retreat away from the contact gives a visible rebound even
    // if the hand was already resting against a wall at the start of the swing.
    const recoil = anchor.clone().sub(hit.point);
    if (recoil.lengthSq() > 1e-6) {
      recoil.normalize().multiplyScalar(fist ? .035 : .06);
      const rebound = pivot.getWorldPosition(new THREE.Vector3()).add(recoil);
      meleeImpact.position.copy(pivot.parent.worldToLocal(rebound));
    }
    if (same) meleeImpact.rotation.slerp(previous.rotation, .12);
  }
  object.updateWorldMatrix(true, false);
  points = samples.map(sample => object.localToWorld(sample.point.clone()));
  previousMelee.set(pivot, {
    object, position: pivot.position.clone(), rotation: pivot.quaternion.clone(), points,
    worldPosition: object.getWorldPosition(new THREE.Vector3()),
    worldRotation: object.getWorldQuaternion(new THREE.Quaternion())
  });
}

function updateMeleeContact(dt) {
  if (pendingPunchSound && player.attackTimer <= 0) {
    pendingPunchSound = false;
    playSwingFast();
  }
  const weapon = RIGHT_WEAPONS[gameState.activeRightWeapon];
  if (gameState.screen !== 'playing' || !weapon || weapon.isRanged || weapon.id === 'dynamite' || gameState.inCar || player.ragdoll || swimState.active || player.mantle.active || climb.on || meteorDrop.active || legBreak.active || cinematicRespawnActive) {
    previousMelee.clear();
    return;
  }
  const view = gameState.thirdPerson;
  const origin = new THREE.Vector3(player.x, player.y, player.z);
  if (lastMeleeView !== view || lastMeleeOrigin.distanceToSquared(origin) > 9) {
    previousMelee.clear();
    meleeImpact = null;
  }
  lastMeleeView = view;
  lastMeleeOrigin.copy(origin);
  const active = player.attackTimer > 0;
  const targets = meleeTargetBoxes();
  if (gameState.gorillaForm && weapon.id==='fists') {
    // Sweep through the forward reach of the gorilla, independent of the hidden human rig.
    const progress=1-player.attackTimer/Math.max(.01,player.attackDuration);
    if (active && !player.hitApplied && progress>=.3 && progress<=.85) {
      origin.y+=1.24;
      const end=origin.clone().add(new THREE.Vector3(-Math.sin(player.bodyYaw)*1.48,.03,-Math.cos(player.bodyYaw)*1.48));
      evaluateMeleeHit(traceMelee(origin,end,.28,targets));
    }
    return;
  }
  const left = weapon.id === 'fists' && player.punchCombo === 1;
  if (gameState.thirdPerson) {
    const hand = left ? playerRig.tpHandL : playerRig.tpHandR;
    const arm = left ? tpArmL : tpArmR;
    const object = weapon.id === 'fists' ? (hand || (left ? tpElbowL : tpElbowR)) : heldThird;
    constrainMeleePose(arm, object, weapon.id === 'fists', active, dt, targets);
    if (weapon.id === 'fists') constrainMeleePose(left ? tpArmR : tpArmL, left ? playerRig.tpHandR : playerRig.tpHandL, true, false, dt, targets);
  } else {
    const arm = left ? fpLeft : fpRight;
    constrainMeleePose(arm.pivot, weapon.id === 'fists' ? arm.fist : arm.itemMount.children[0],
      weapon.id === 'fists', active, dt, targets);
    if (weapon.id === 'fists') {
      const other = left ? fpRight : fpLeft;
      constrainMeleePose(other.pivot, other.fist, true, false, dt, targets);
    }
  }
  if (!active) meleeImpact = null;
}

hooks.crushPlayer=()=>{
  if(cinematicRespawnActive || gameState.introActive || gameState.hp<=0) return;
  gameState.damageCooldown=0;
  applyPlayerDamage(gameState.hp,'Building collapse');
  player.y=terrainH(player.x,player.z);
  player.vy=player.pvx=player.pvz=0;
  player.grounded=true;
  camera.position.set(player.x,player.y+.18,player.z);
  const eyes=getEl('wake-eyes');
  if(eyes) eyes.style.display='block';
};

export function applyPlayerDamage(amount, sourceLabel) {
  if (gameState.templeActive || cinematicRespawnActive || gameState.introActive) return;
  if (gameState.damageCooldown > 0) return;
  gameState.damageCooldown = 0.45;
  gameState.hp = Math.max(0, gameState.hp - amount);
  sfx.damage();
  flashEdge('rgba(239, 68, 68, 0.48)');
  pushFeed(`-${Math.round(amount)} HP (${sourceLabel})`, 'border-l-rose-500');
  if (gameState.hp <= 0) {
    if (hooks.mpIsGuest()) hooks.mpWorldEvent({ t: 'died' });
    else {
      clearWantedLevel();
      hooks.mpWorldEvent({ t: 'player_died' });
    }
    triggerCinematicRespawn();

  }
  hooks.updateHUD();
}

export function triggerMeteorLanding(targetX, targetZ, startAlt = 260) {
  let rawX = player.x;
  let rawZ = player.z;
  let alt = startAlt;

  if (targetX && typeof targetX === 'object') {
    if (Number.isFinite(targetX.x)) rawX = targetX.x;
    if (Number.isFinite(targetX.z)) rawZ = targetX.z;
    if (Number.isFinite(targetX.altitude)) alt = targetX.altitude;
  } else {
    if (Number.isFinite(targetX)) rawX = targetX;
    if (Number.isFinite(targetZ)) rawZ = targetZ;
  }

  if (gameState.inCar) exitCurrentCar(true);

  climb.on = false;
  player.attackTimer = 0;
  player.mantle.active = false;
  player.slideTimer = 0;
  player.airSlideReady = false;
  player.crouching = false;
  player.coyote = 0;
  player.ragdoll = false;
  resetRagdollRoll();
  cancelPunchCharge();
  inputState.isPrimaryFireHeld = false;
  gameState.isAiming = false;
  clearLegBreak();
  clearSwimPosture();

  const clamped = clampMeteorPosition(rawX, rawZ);
  const floorY = computeSupportFloor(clamped.x, clamped.z, 300, 0.5);
  const spawnY = Math.max(alt, floorY + 180);

  meteorDrop.active = true;
  meteorDrop.timer = 0;
  meteorDrop.x = clamped.x;
  meteorDrop.y = spawnY;
  meteorDrop.z = clamped.z;
  meteorDrop.vx = 0;
  meteorDrop.vy = -31;
  meteorDrop.vz = 0;
  meteorDrop.cameraShake = 0;

  player.x = clamped.x;
  player.y = spawnY;
  player.z = clamped.z;
  player.vy = 0;
  player.pvx = 0;
  player.pvz = 0;
  player.grounded = false;
  player.peakAirY = spawnY;

  resetSkydiveFlameTrail();
  hasPlayerLanded = false;
  fpRoot.visible = false;
  refreshFlashlightBeam();
  tpRig.visible = true;
  tpRig.position.set(player.x, player.y, player.z);
  tpRig.rotation.set(0, player.yaw, 0);
  meteorCore.visible = false;
  meteorGroup.visible = true;
  meteorGroup.position.set(player.x, player.y + 0.9, player.z);
  meteorReticle.visible = true;

  const banner = getEl('meteor-aim-banner');
  if (banner) banner.style.display = 'flex';

  if (typeof sfx.meteorDive === 'function') sfx.meteorDive();
  pushFeed('SKYDIVE DROP INBOUND â€” STEER WITH [WASD] â€¢ [SHIFT] FAST DIVE', 'border-l-amber-400');
  updateZoneAndPrompts(true);
}

let wakeupTime = 0;
let wakeupSkipStarted = null;
let wakeupFov = 72;
let wakeupGroundY = 0;
const wakeupHip = new THREE.Vector3();
const wakeupHipOffset = new THREE.Vector3();

export function setWakeupSkipHeld(held) {
  const prompt = getEl('cutscene-skip');
  if (held && gameState.introActive && gameState.screen === 'playing') {
    if (wakeupSkipStarted === null) wakeupSkipStarted = performance.now();
    if (prompt) prompt.hidden = false;
  } else {
    wakeupSkipStarted = null;
    if (prompt) {
      prompt.hidden = true;
      prompt.style.setProperty('--skip-progress', '0%');
    }
  }
}

export function starterSpawn() {
  return { x: STARTER_HOME.x - 0.3, y: STARTER_HOME.y + 0.08,
    z: STARTER_HOME.z, yaw: -Math.PI / 2, pitch: 0 };
}

function finishWakeup() {
  setWakeupSkipHeld(false);
  gameState.introActive = false;
  gameState.thirdPerson = 0;
  document.body.classList.remove('intro-active');
  const eyes = getEl('wake-eyes');
  if (eyes) eyes.style.display = 'none';
  if (playerRig.face) setFaceMood(playerRig.face, 'neutral', false);
  tpRig.visible = false;
  tpRig.rotation.set(0, player.yaw, 0, 'XYZ');
  tpHip.rotation.set(0, 0, 0);
  tpHip.position.y = 0.88;
  player.bodyYaw = player.yaw;
  player.headYaw = 0;
  camera.fov = wakeupFov;
  camera.updateProjectionMatrix();
  camera.position.set(player.x, player.y + player.eyeHeight, player.z);
  camera.rotation.set(0, player.yaw, 0, 'YXZ');
  hooks.releaseControls?.();
  hasPlayerLanded = true;
  syncFpVisibility();
  hooks.updateHUD?.(true);
}

export function startWakeup() {
  setWakeupSkipHeld(false);
  wakeupTime = 0;
  wakeupFov = camera.fov;
  wakeupGroundY = STARTER_HOME.y + .08;
  gameState.introActive = true;
  gameState.thirdPerson = 1;
  document.body.classList.add('intro-active');
  hooks.releaseControls?.();
  fpRoot.visible = false;
  tpRig.visible = false;
  refreshFlashlightBeam();
  forceChunkUpdateAt(player.x, player.z);
  camera.fov = 65;
  camera.updateProjectionMatrix();
  updateWakeup(0);
}

function updateWakeup(dt) {
  if (wakeupSkipStarted !== null) {
    const progress = Math.min(1, (performance.now() - wakeupSkipStarted) / 1000);
    getEl('cutscene-skip')?.style.setProperty('--skip-progress', `${progress * 100}%`);
    if (progress >= 1) {
      if (cinematicRespawnActive) cinematicRespawnTimer = 14.1;
      else wakeupTime = 21;
    }
  }
  wakeupTime += dt;
  const t = wakeupTime;
  const { x, y, z } = STARTER_HOME;
  const ease = (a, b) => THREE.MathUtils.smoothstep(t, a, b);
  const pulse = (a, b, c) => ease(a, b) * (1 - ease(b, c));
  const eyes = getEl('wake-eyes');
  fpRoot.visible = false;
  fpKickLeg.visible = false;

  // Two sleepy blinks followed by a gradual opening, from the pillow's POV.
  if (t < 3.8) {
    tpRig.visible = false;
    const aperture = 0.48 * pulse(0.48, 1.0, 1.27) + 0.76 * pulse(1.27, 1.8, 2.08) + 1.25 * ease(2.08, 3.45);
    const breathe = Math.sin(t * 2.1) * 0.009;
    camera.position.set(x - 1.15, y + 0.62 + breathe, z - 0.79);
    camera.lookAt(x - 1.13, y + 2.2, z - 0.66);
    if (eyes) {
      eyes.style.display = 'block';
      eyes.style.opacity = String(1 - ease(3.28, 3.72));
      eyes.style.background = aperture < .005 ? '#000' : `radial-gradient(ellipse ${85 + aperture * 35}% ${aperture * 54}% at 50% 50%, transparent 54%, #000 100%)`;
    }
    return;
  }
  if (eyes) eyes.style.display = 'none';
  tpRig.visible = true;

  // Keep the hips anchored to the mattress as the body folds up into a seated pose.
  const sit = ease(4.7, 7.1);
  const rub = pulse(7.0, 7.75, 9.15);
  const yawn = pulse(9.0, 9.85, 11.0);
  const stand = ease(11.2, 14.15);
  const scratch = pulse(14.35, 15.15, 16.65);
  const walkTime = Math.max(0, t - 16.8);
  const walkDuration = 4.15;
  const walk = THREE.MathUtils.clamp(walkTime / walkDuration, 0, 1);
  // Ease into and out of the walk, with a steady speed along the doorway's center.
  const travel = walk - Math.sin(walk * Math.PI * 2) * 0.065;
  const walking = Math.min(1, walkTime / .35, (1 - walk) * 8);
  const stride = Math.sin(travel * Math.PI * 8);
  const leftStride = stride * walking;
  const seated = sit * (1 - stand);
  const turn = Math.PI + Math.PI / 2 * stand;
  const hipX = x - 1.15 + stand * 1.05 + travel * 4.45;
  const hipZ = z + 0.04 + seated * 0.15;
  const footY = computeSupportFloor(hipX, hipZ, y + .08, player.radius);
  if (walkTime > 0) wakeupGroundY = Math.max(footY, THREE.MathUtils.damp(wakeupGroundY, footY, 10, dt));
  const standingY = wakeupGroundY;
  const hipY = THREE.MathUtils.lerp(y + .54 + sit * .09, standingY + .88, stand) + Math.abs(stride) * .025 * walking;
  wakeupHip.set(hipX, hipY, hipZ);
  tpRig.rotation.set(Math.PI / 2 * (1 - sit), turn, 0, 'YXZ');
  tpHip.position.y = .88;
  tpHip.rotation.set(0, 0, 0);
  wakeupHipOffset.set(0, .88, 0).applyQuaternion(tpRig.quaternion);
  tpRig.position.copy(wakeupHip).sub(wakeupHipOffset);

  const brace = Math.sin(Math.PI * sit) * (1 - stand);
  const riseLean = Math.sin(stand * Math.PI);
  tpTorso.rotation.set(-.12 * seated - .32 * riseLean - .07 * scratch, .12 * scratch, 0);
  tpHead.rotation.set(.16 * rub - .22 * yawn + .07 * scratch, Math.sin(t * 8) * .05 * rub - .19 * scratch, -.045 * scratch);
  tpLegL.rotation.set(1.46 * seated + leftStride * .53, 0, 0);
  tpLegR.rotation.set(1.46 * seated - leftStride * .53, 0, 0);
  tpKneeL.rotation.x = -1.37 * seated - Math.max(0, -leftStride) * .57;
  tpKneeR.rotation.x = -1.37 * seated - Math.max(0, leftStride) * .57;
  tpArmL.rotation.set(-.35 * brace + 2.02 * rub + .65 * yawn - .27 * leftStride, -.54 * rub, .43 * rub - .05);
  tpArmR.rotation.set(-.35 * brace + 2.02 * rub + 1.75 * yawn + .27 * leftStride - 1.1 * scratch,
    .54 * rub + .85 * yawn + .30 * scratch, -.43 * rub - .65 * yawn - .50 * scratch + .05);
  tpElbowL.rotation.x = .16 * stand + (1.72 + .12 * Math.sin(t * 19)) * rub + .75 * yawn;
  tpElbowR.rotation.x = .16 * stand + (1.72 - .12 * Math.sin(t * 19)) * rub + 2.05 * yawn + (1.34 + .13 * Math.sin(t * 17)) * scratch;
  if (playerRig.face) setFaceMood(playerRig.face, yawn > .26 ? 'yawn' : 'neutral', rub > .18 || t < 4.3);

  // The interior angle moves gently as he sits and stands. Cut to the yard
  // only when his body clears the doorway, so the camera never clips the wall.
  if (hipX < x + 2.66) {
    const slideCamera = ease(11.8, 14.4);
    camera.position.set(x + 1.86 - slideCamera * 3.35, y + 1.73, z + 1.4);
    camera.lookAt(hipX, hipY + .45 * sit, hipZ);
  } else {
    camera.position.set(x + 5.7 + travel * .55, y + 1.65, z - 2.45);
    camera.lookAt(hipX, standingY + 1.24, hipZ);
  }
  if (stand > 0.99) {
    player.x = hipX;
    player.y = standingY;
    player.z = hipZ;
    player.yaw = -Math.PI / 2;
    player.pitch = 0;
    player.pvx = player.pvz = player.vy = 0;
    player.grounded = true;
  }
  if (walk >= 1) {
    player.y = footY;
    finishWakeup();
  }
}

let cinematicRespawnActive = false;
let cinematicRespawnTimer = 0;
let savedThirdPerson = 0;
let respawnFov = 72;
let ambulanceRoot;
let respawnGround = 0;
let heartAttackIntro = false;
let ambulanceRecoveryPending = false;
let wastedTimer = 0;

function showWasted(visible) {
  document.body.classList.toggle('wasted-active', visible);
  const wasted = getEl('wasted-screen');
  if (wasted) wasted.style.display = visible ? 'flex' : 'none';
}

export function triggerCinematicRespawn(manual = false) {
  if (hooks.arenaRespawn?.()) return;
  if (cinematicRespawnActive) return;
  setWakeupSkipHeld(false);
  resetTemple();
  cinematicRespawnActive = true;
  cinematicRespawnTimer = 0;
  heartAttackIntro = manual;
  wastedTimer = manual ? 0 : 2.6;
  showWasted(!manual);
  savedThirdPerson = gameState.thirdPerson || 0;
  hooks.releaseAircraftForRespawn?.();
  respawnFov = camera.fov;
  camera.fov = 75;
  camera.updateProjectionMatrix();
  if (gameState.inCar) exitCurrentCar(true);
  meteorDrop.active = false;
  meteorGroup.visible = meteorCore.visible = meteorReticle.visible = false;
  resetSkydiveFlameTrail();
  climb.on = false;
  player.attackTimer = 0;
  player.mantle.active = false;
  player.slideTimer = 0;
  player.airSlideReady = false;
  player.crouching = false;
  player.coyote = 0;
  player.ragdoll = false;
  resetRagdollRoll();
  cancelPunchCharge();
  clearLegBreak();
  clearSwimPosture();
  if (gameState.inventoryOpen) hooks.closeInventoryModal();
  if (gameState.quickTransportOpen) hooks.closeQuickTransport();
  if (gameState.mapOpen) hooks.closeMapModal();
  if (gameState.settingsOpen) hooks.closeSettingsModal();
  hooks.hideWeaponWheel?.();
  hooks.releaseControls?.();
  inputState.isPrimaryFireHeld = false;
  gameState.isAiming = false;
  gameState.introActive = true;
  gameState.thirdPerson = 1;
  document.body.classList.add('intro-active');
  const eyes = getEl('wake-eyes');
  if (eyes) {
    eyes.style.display = 'none';
    eyes.style.opacity = '1';
    eyes.style.background = '#000';
  }
  const banner = getEl('meteor-aim-banner');
  if (banner) banner.style.display = 'none';
  fpRoot.visible = fpKickLeg.visible = tpRig.visible = false;
  refreshFlashlightBeam();
  ambulanceRecoveryPending = !manual;
}

function beginAmbulanceRecovery() {
  // Regular world streaming can prepare the destination during the closed-eye shot.
  player.x = dropX;
  player.z = dropZ;
  player.y = STARTER_HOME.y;
  player.vy = player.pvx = player.pvz = 0;
  player.grounded = true;
  respawnGround = computeSupportFloor(dropX, dropZ, STARTER_HOME.y + .08, player.radius);
  ambulanceRoot = startAmbulance();
  pushFeed('MEDICAL RESPONSE IN PROGRESS', 'border-l-rose-500');
}

function finishCinematicRespawn() {
  cinematicRespawnActive = false;
  gameState.introActive = false;
  document.body.classList.remove('intro-active');
  const eyes = getEl('wake-eyes');
  if (eyes) eyes.style.display = 'none';
  player.x = dropX; player.y = respawnGround; player.z = dropZ;
  player.yaw = -Math.PI / 2; player.pitch = 0;
  player.bodyYaw = player.yaw; player.headYaw = 0;
  player.eyeHeight = 1.62;
  player.vy = player.pvx = player.pvz = 0;
  player.grounded = true; player.peakAirY = player.y;
  player.lastSafe = { x: player.x, y: player.y, z: player.z };
  tpRig.position.set(player.x, player.y, player.z);
  tpRig.rotation.set(0, player.yaw, 0, 'XYZ');
  tpHip.position.y = .88;
  for (const joint of [tpHip, tpTorso, tpHead, tpArmL, tpArmR, tpElbowL, tpElbowR, tpLegL, tpLegR, tpKneeL, tpKneeR]) joint.rotation.set(0, 0, 0);
  gameState.hp = gameState.maxHp;
  gameState.stamina = 200;
  gameState.cash = Math.max(0, gameState.cash - 50);
  gameState.damageCooldown = 2;
  gameState.thirdPerson = savedThirdPerson;
  camera.fov = respawnFov;
  camera.updateProjectionMatrix();
  const thirdPerson = Boolean(gameState.thirdPerson);
  camera.position.set(player.x - (thirdPerson ? 2.7 : 0), player.y + player.eyeHeight + (thirdPerson ? .3 : 0), player.z);
  if (thirdPerson) camera.lookAt(player.x, player.y + 1.35, player.z);
  else camera.rotation.set(0, player.yaw, 0, 'YXZ');
  tpRig.visible = thirdPerson;
  hasPlayerLanded = true;
  hooks.releaseControls?.();
  syncFpVisibility();
  departAmbulance();
  pushFeed('REVIVED AT HOME (-$50 MEDICAL FEE)', 'border-l-emerald-400');
  hooks.updateHUD?.(true);
}

function updateCinematicRespawn(dt) {
  if (wakeupSkipStarted !== null) {
    const progress = Math.min(1, (performance.now() - wakeupSkipStarted) / 1000);
    getEl('cutscene-skip')?.style.setProperty('--skip-progress', `${progress * 100}%`);
    if (progress >= 1) cinematicRespawnTimer = 14.1;
  }
  if (wastedTimer > 0) {
    wastedTimer = Math.max(0, wastedTimer - dt);
    if (wastedTimer > 0) return;
    showWasted(false);
  }
  cinematicRespawnTimer += dt;
  if (ambulanceRecoveryPending) {
    ambulanceRecoveryPending = false;
    beginAmbulanceRecovery();
  }
  const t = cinematicRespawnTimer;
  const ease = (a, b) => THREE.MathUtils.smoothstep(t, a, b);
  const eyes = getEl('wake-eyes');
  fpRoot.visible = fpKickLeg.visible = false;
  if (heartAttackIntro) {
    const clutch = ease(0, .65);
    const kneel = ease(1.05, 2.65);
    tpRig.visible = true;
    tpRig.position.set(player.x, player.y, player.z);
    tpRig.rotation.set(0, player.yaw, 0);
    tpHip.position.y = .88 - .46 * kneel;
    tpHip.rotation.set(.18 * kneel, 0, 0);
    tpTorso.rotation.set(-.35 * clutch - .22 * kneel, 0, 0);
    tpHead.rotation.set(.2 * kneel, 0, 0);
    tpArmL.rotation.set(1.05 * clutch, -.55 * clutch, -.35 * clutch);
    tpArmR.rotation.set(1.15 * clutch, .55 * clutch, .35 * clutch);
    tpElbowL.rotation.x = tpElbowR.rotation.x = 1.65 * clutch;
    tpLegL.rotation.x = tpLegR.rotation.x = 1.35 * kneel;
    tpKneeL.rotation.x = tpKneeR.rotation.x = -1.65 * kneel;
    const pulse = Math.pow(Math.max(0, Math.sin(t * 10)), 3);
    if (eyes) {
      eyes.style.display = 'block';
      eyes.style.opacity = String(Math.max(.12 + .55 * pulse, ease(2.85, 3.45)));
      eyes.style.background = `radial-gradient(ellipse at center, transparent 30%, rgba(105, 0, 0, .85) 78%, black 100%)`;
    }
    const cy = player.y + 1.35 - kneel * .35;
    const cx = player.x - Math.sin(player.yaw) * 3.3;
    const cz = player.z - Math.cos(player.yaw) * 3.3;
    const safe = resolveCameraPosition(player.x, cy, player.z, cx, cy + .25, cz);
    camera.position.set(safe.x, safe.y, safe.z);
    camera.lookAt(player.x, cy, player.z);
    camera.fov = 75 - pulse * 4;
    camera.updateProjectionMatrix();
    if (t >= 3.45) {
      heartAttackIntro = false;
      cinematicRespawnTimer = 0;
      tpRig.visible = false;
      camera.fov = 75;
      camera.updateProjectionMatrix();
      if (eyes) { eyes.style.opacity = '1'; eyes.style.background = '#000'; }
      beginAmbulanceRecovery();
    }
    return;
  }
  if (t < 5.1) {
    tpRig.visible = false;
    poseDoctors(true);
    ambulancePatientView(camera);
    const aperture = ease(2.6, 3.7) * 1.25;
    if (eyes) {
      eyes.style.display = 'block';
      eyes.style.opacity = String(1 - ease(3.65, 4.05));
      eyes.style.background = aperture < .005 ? '#000' : `radial-gradient(ellipse ${85 + aperture * 35}% ${aperture * 54}% at 50% 50%, transparent 54%, #000 100%)`;
    }
    return;
  }
  if (eyes) eyes.style.display = 'none';
  respawnGround = computeSupportFloor(dropX, dropZ, STARTER_HOME.y + .08, player.radius);
  ambulanceArrive(ease(5.1, 8.8));
  ambulanceDoors(ease(8.9, 10.0) * (1 - ease(13.1, 14.0)));
  const kick = ease(10.3, 10.8) * (1 - ease(10.8, 11.3));
  poseDoctors(false, kick);
  const x = ambulanceRoot.position.x;
  const y = ambulanceRoot.position.y;
  camera.position.set(dropX + 1.2 + (1 - ease(5.1, 8.8)) * 13, respawnGround + 2.15, dropZ - 3.15);
  camera.lookAt(x - 2.0, y + 1.25, dropZ);
  if (t >= 10.0) {
    tpRig.visible = true;
    const ejection = ease(10.75, 11.6);
    const recover = ease(12.0, 13.4);
    const fall = Math.sin(ejection * Math.PI);
    tpRig.position.set(THREE.MathUtils.lerp(x - 2.55, dropX, ejection), THREE.MathUtils.lerp(y + .72, respawnGround, ejection) + fall * .24, dropZ);
    tpRig.rotation.set(0, Math.PI / 2 - Math.PI * ease(12.7, 13.7), 0, 'XYZ');
    tpHip.position.y = .88 - .58 * ejection * (1 - recover);
    tpHip.rotation.x = -1.35 * ejection * (1 - recover);
    tpTorso.rotation.x = .25 * fall;
    tpHead.rotation.x = .12 * fall;
    tpArmL.rotation.set(.8 * fall, 0, -.5 * fall);
    tpArmR.rotation.set(.8 * fall, 0, .5 * fall);
    tpLegL.rotation.x = tpLegR.rotation.x = .7 * ejection * (1 - recover);
    tpKneeL.rotation.x = tpKneeR.rotation.x = -.8 * ejection * (1 - recover);
    camera.position.set(dropX - 1.2, respawnGround + 2.05, dropZ - 3.1);
    camera.lookAt((x - 2.6 + tpRig.position.x) / 2, y + 1.15, dropZ);
  }
  if (t >= 14.1) finishCinematicRespawn();
}

let _promptT = 0;
const _pTxt = new WeakMap(), _pCls = new WeakMap();
function pText(el, v) { if (el && _pTxt.get(el) !== v) { _pTxt.set(el, v); el.textContent = v; } }
function pShow(el, on) { if (el && _pCls.get(el) !== on) { _pCls.set(el, on); el.classList.toggle('hidden', !on); } }

const pins = ['pocket','interact','talk','street','utility','mantle'].map(id => ({
  id, active: false, target: null, x: 0, y: 0,
  at(target, height = 1.25) { this.target = target; this.height = height; }
}));
const [pocketPin, usePin, talkPin, streetPin, itemPin, climbPin] = pins;
const pocketPosition = new THREE.Vector3();
const reachPosition = new THREE.Vector3();
const projected = new THREE.Vector3();

export function projectActionPrompts(flying) {
  const riding = flying || gameState.inCar || swimState.jet || swimState.surfing;
  if (riding && usePin.active) showAction(usePin, '', '');
  const mesh = pp.npc?.mesh;
  pocketPin.active = !!mesh?.visible && !pp.npc.picked && !riding && canPickpocket();
  pShow(getEl('pocket-prompt'), pocketPin.active);
  if (pocketPin.active) {
    const side = (player.x - pp.npc.x) * Math.cos(mesh.rotation.y) - (player.z - pp.npc.z) * Math.sin(mesh.rotation.y);
    mesh.userData.hip.localToWorld(pocketPosition.set(side < 0 ? -.17 : .17, -.06, -.08));
    pocketPin.at(pocketPosition, 0);
    const progress = getEl('pocket-progress');
    pShow(progress, pp.prog > 0);
    progress.value = pp.prog;
  }
  let ready = false;
  for (let i = 0; i < pins.length; i++) {
    const pin = pins[i];
    if (!pin.active) continue;
    const style = getEl(pin.id + '-prompt').style;
    const t = pin.target;
    let x = innerWidth * .5, y = innerHeight * .27;
    if (t) {
      if (!ready) { camera.updateMatrixWorld(); ready = true; }
      projected.set(t.x, (t.y ?? player.y) + pin.height, t.z).project(camera);
      if (!(Math.abs(projected.x) <= 1 && Math.abs(projected.y) <= 1 && Math.abs(projected.z) <= 1)) {
        style.visibility = 'hidden';
        pin.y = -999;
        continue;
      }
      x *= 1 + projected.x;
      y = innerHeight * (.5 - projected.y * .5);
    }
    if (pin.y === -999) style.visibility = '';
    x = Math.round(x);
    y = Math.max(52, Math.round(y));
    for (let j = 0; j < i; j++) {
      const prev = pins[j];
      if (prev.active && Math.abs(prev.x - x) < 220 && Math.abs(prev.y - y) < 46) y = prev.y + 46;
    }
    if (pin.x === x && pin.y === y) continue;
    pin.x = x;
    pin.y = y;
    style.transform = `translate3d(${x}px,${y}px,0) translate(clamp(-${x}px,-50%,calc(100vw - ${x}px - 100%)),-100%)`;
  }
}

function showAction(pin, key, action) {
  const id = pin.id;
  pin.active = !!action;
  pShow(getEl(id + '-prompt'), !!action);
  if (!action) return;
  pText(getEl(id + '-key'), key);
  pText(getEl(id + '-text'), action);
}

const BIOME_LABELS = {
  alpine: 'FROSTPINE ALPINE',
  woods: 'EMERALD WOODS',
  cove: 'SUNSET COVE',
  jungle: 'VERDANT JUNGLE',
  desert: 'REDROCK DESERT',
  japan: 'JAPAN - AURAFUJI ISLAND',
  hills: 'AURA HILLS',
  mountains: 'SOUTHERN RANGE',
  highland: 'AURA HEIGHTS',
  sea: 'OPEN WATER'
};

export function updateZoneAndPrompts(force = false) {
  const now = performance.now();
  if (!force && now - _promptT < 100) return;
  _promptT = now;
  let zone = 'SUNNYVALE CITY';
  for (let i = 0; i < enterableZones.length; i++) {
    const ez = enterableZones[i];
    if (insideRoom(ez,5)) {
      zone = ez.name;
      break;
    }
  }
  if (zone === 'SUNNYVALE CITY') {
    const b = biomeAt(player.x, player.z);
    const pz = PLAN.planZone(player.x, player.z);
    const onI88 = onFreeway(player.x, player.z, 1) && (player.z >= PLAN.I88.rampDownEnd || player.y > terrainH(player.x, player.z) + 1);
    if (onI88) zone = 'I-88 INTERSTATE FREEWAY';
    else if (pz) zone = pz;
    else if (b !== 'city') zone = BIOME_LABELS[b] || 'SUNNYVALE CITY';
    else if (player.z > 310 + LOS_AURA_DZ) zone = player.z < 450 + LOS_AURA_DZ ? 'SANTA AURA BOARDWALK' : 'LOS AURA';
    else if (Math.abs(player.x) < 17 && Math.abs(player.z) < 17) zone = 'CENTRAL PLAZA';
    else if (player.z < -72) zone = player.z < -192 ? 'SUNNYVALE' : 'DOWNTOWN SKYSCRAPER DISTRICT';
    else if (player.x < -22 && player.z < -22) zone = 'COMMERCIAL DISTRICT';
    else if (player.x > 22 && player.z < -22) zone = 'BRICKWOOD APARTMENTS';
    else if (player.x > 22 && player.z > 22) zone = 'HARBOR CONTAINER YARD';
    else zone = 'SUBURBAN NEIGHBORHOOD';
  }
  if (swimState.active) {
    const wb = getWaterBodyAt(player.x, player.z);
    zone = PLAN.planZone(player.x,player.z)==='COPPER NARROWS' ? 'COPPER NARROWS'
      : wb && wb.isOcean ? 'OPEN WATER' : 'RIVER SWIM';
  }
  gameState.zoneName = zone;
  const blocked = gameState.quickTransportOpen || gameState.kingpinDialogueActive || meteorDrop.active || gameState.weaponWheelOpen || gameState.inventoryOpen || gameState.mapOpen ||
    gameState.settingsOpen || climb.on || player.mantle.active;
  for (const pin of pins) pin.target = null;
  let action = '', actionKey = 'F', talk = '', street = '', utility = '', utilityKey = 'U';
  const onFoot = !gameState.inCar && !swimState.jet;
  if (!blocked) {
    if (onFoot && gameState.jackTarget) {
      action = 'PULL OFFICER OUT & TAKE CRUISER';
      usePin.at(gameState.jackTarget.mesh.position, 1.7);
    } else if (onFoot) {
      action = trailerPrompt(usePin);
      if (!action && (action = jetPrompt())) usePin.at(ski.model.root.position, 1.45);
    }
    if(swimState.jet) talk=kingpinTalkPrompt(talkPin);
    if (onFoot && !action) {
      const door = getNearestDoor();
      action = doorPromptText(door);
      if (door) usePin.at(door, 1.55);
      if (!action) {
        const fridge = nearbyFridge();
        if (fridge) usePin.at(fridge, 1.5);
        if (fridge) action = fridge.open ? 'CLOSE REFRIGERATOR' : 'OPEN REFRIGERATOR';
      }
      if (!action) {
        const below = under();
        const i = nearestManhole(below ? 3.2 : 2.4);
        if (i >= 0) usePin.at({x: manholes[i][0], z: manholes[i][1]}, below ? 1.6 : .3);
        if (i >= 0) action = below ? 'CLIMB TO SURFACE' : manholeOpen[i] ? 'CLIMB DOWN' : 'OPEN MANHOLE';
      }
      if (!action) {
        const hint = aura.ahHint?.(usePin);
        if (hint) {
          const prefix = hint.match(/^\[([^\]]+)\]\s*/);
          actionKey = prefix?.[1] || 'F';
          action = prefix ? hint.slice(prefix[0].length) : hint;
        }
      }
      if (!action) {
        const elev = getNearestElevatorPad();
        if (elev) usePin.at(elev.toRoof ? elev.sk.lobbyPad : elev.sk.roofPad, .6);
        if (elev) action = elev.toRoof ? 'RIDE TO ROOF' : 'RIDE TO LOBBY';
        else {
          const car = getNearestVehicle(4.2);
          if (car) usePin.at(car.v, car.v.isMotorcycle || car.v.isBicycle ? 1.15 : 1.6);
          if (car) action = 'DRIVE';
        }
      }
    }
    if (onFoot) {
      for (const zone of sausageRefillZones) {
        const dx = player.x-zone.x, dz = player.z-zone.z;
        if (dx*dx+dz*dz < 9.61 && Math.abs(player.y-zone.y) < 1.8) {
          talkPin.at(zone);
          talk = 'REFILL SAUSAGES (' + MAX_HOTDOG_AMMO + ')';
          break;
        }
      }
      if (!talk) talk = interceptorPrompt(talkPin) || pawnTalkPrompt(talkPin) || kingpinTalkPrompt(talkPin);
      if (!talk) for (const npc of npcs) {
        if (!npc.spawned || npc.asleep) continue;
        const dx = player.x-npc.x, dz = player.z-npc.z;
        if (dx*dx+dz*dz >= 6.25 || Math.abs(player.y-(npc.y ?? 0.18)) >= 1.8) continue;
        talkPin.at(npc, 1.96);
        talk = 'TALK TO ' + npc.name;
        if (npc.surfVendor) talk = gameState.leftHotbar.some(item => item?.id === 'surfboard')
          ? 'EQUIP SURFBOARD' : 'BUY SURFBOARD FROM KAI - $10';
        break;
      }
      street = gameState.streetAction;
      if (street) streetPin.at(gameState.streetTarget);
      if (gameState.leftHotbar[gameState.activeLeftSlot]?.id === 'surfboard' &&
          (swimState.active || swimState.wading || zone === 'SUNSET STRAND')) {
        if (!swimState.surfing) utility = gameState.boardReady ? 'STOW SURFBOARD' : 'USE SURFBOARD';
      } else if (!swimState.active && gameState.activeRightWeapon !== 'dynamite' && !RIGHT_WEAPONS[gameState.activeRightWeapon]?.isRanged &&
                 !legBreak.active && !player.ragdoll && !player.attackTimer && !_bat.charging && !_punch.charging) {
        const stock = nearbyStock();
        if (stock) {
          itemPin.at(stock, .24);
          utilityKey = 'LMB';
          utility = 'PICK UP ' + (LEFT_ITEMS[stock.id]?.name || stock.id);
        }
      }
    }
  }
  showAction(usePin, actionKey, action);
  const demolition = blocked ? null : hooks.missionPrompt?.();
  if (demolition) talkPin.at(demolition.target);
  showAction(talkPin, demolition?.key || 'E', demolition?.text || talk);
  showAction(streetPin, 'Z', street);
  const pawnPrompt = blocked ? '' : pawnPickupPrompt(itemPin);
  showAction(itemPin, pawnPrompt ? 'P' : utilityKey, pawnPrompt || utility);
  const ledge = !blocked && onFoot && !action && !talk && !street && !utility && !pawnPrompt && findMantleTarget();
  climbPin.active = !!ledge;
  if (ledge) climbPin.at(ledge, .2);
  pShow(getEl('mantle-prompt'), !!ledge);
}

function stepParticles(dt) {
  let i = particleBursts.length - 1;
  while (i >= 0) {
    const pt = particleBursts[i];
    pt.life -= dt;
    if (pt.life <= 0) {
      worldRoot.remove(pt.mesh);
      const last = particleBursts.length - 1;
      if (i !== last) particleBursts[i] = particleBursts[last];
      particleBursts.pop();
    } else {
      pt.vy -= 14 * dt;
      pt.mesh.position.x += pt.vx * dt;
      pt.mesh.position.y += pt.vy * dt;
      pt.mesh.position.z += pt.vz * dt;
      pt.mesh.scale.setScalar(Math.max(0.01, pt.life));
    }
    i--;
  }
}

const _predPosOut = { x: 0, z: 0 };
let meteorReticleSurfaceTimer = 0;
let meteorReticleSurfaceX = NaN;
let meteorReticleSurfaceZ = NaN;
let meteorReticleSurfaceY = 0;

// CAM_NO_CLIP_V1
const CAM_NONOPAQUE_TAG = /water|trigger|zone|non.?solid|nosolid|decor|foliage|grass|canopy|cloud|smoke/i;
function cameraSolidBlocks(b) {
  if (!b || b.dead) return false;
  if (b.noCameraClip || b.trigger || b.water || b.nonOpaque || b.opaque === false) return false;
  return !CAM_NONOPAQUE_TAG.test(String(b.tag || ''));
}

function isPlayerUnderground() {
  if (!under() || swimState.active) return false;
  const th = terrainH(player.x, player.z);
  if (th > -90 && player.y >= th - 0.6) return false;
  return true;
}

const _camOut = { x: 0, y: 0, z: 0 };
const _camLastAnchor = { x: 0, y: 1.5, z: 0, valid: false };
const _camCandArr = [];
const _camCandSet = new Set();
const _camFwd = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
let _fpWallTuck = 0;

function getCameraNearPad(extra = 0.05) {
  const near = Math.max(0.02, camera.near || 0.1);
  const halfH = Math.tan(THREE.MathUtils.degToRad((camera.fov || 72) * 0.5)) * near;
  const halfW = halfH * (camera.aspect || (16 / 9));
  const halfDiag = Math.hypot(halfW, halfH);
  return Math.max(0.20, Math.min(0.42, halfDiag + extra));
}

function collectCameraCandidates(x0, z0, x1, z1, pad) {
  const query = hooks.queryWorldBoxes;
  if (!query) return worldBoxes;
  const horizLen = Math.hypot(x1 - x0, z1 - z0);
  if (horizLen <= 14) {
    return query((x0 + x1) * 0.5, (z0 + z1) * 0.5, horizLen * 0.5 + pad + 0.5);
  }
  _camCandArr.length = 0;
  _camCandSet.clear();
  const steps = Math.max(2, Math.ceil(horizLen / 10));
  const r = (horizLen / steps) * 0.5 + pad + 0.75;
  for (let s = 0; s < steps; s++) {
    const t = (s + 0.5) / steps;
    const chunk = query(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, r);
    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i];
      if (!_camCandSet.has(b)) {
        _camCandSet.add(b);
        _camCandArr.push(b);
      }
    }
  }
  return _camCandArr;
}

// Returns entry t in [0, 1], -1 if origin starts inside AABB, or -2 on miss.
function slabHitAABB(ox, oy, oz, dx, dy, dz, minX, maxX, minY, maxY, minZ, maxZ) {
  let tMin = -Infinity;
  let tMax = Infinity;

  if (Math.abs(dx) < 1e-8) {
    if (ox < minX || ox > maxX) return -2;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return -2;
  }

  if (Math.abs(dy) < 1e-8) {
    if (oy < minY || oy > maxY) return -2;
  } else {
    const inv = 1 / dy;
    let t1 = (minY - oy) * inv;
    let t2 = (maxY - oy) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return -2;
  }

  if (Math.abs(dz) < 1e-8) {
    if (oz < minZ || oz > maxZ) return -2;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return -2;
  }

  if (tMax < 0 || tMin > 1) return -2;
  if (tMin < 0) return -1;
  return tMin;
}

function slabExitT(x, y, z, dx, dy, dz, loX, hiX, loY, hiY, loZ, hiZ) {
  let tExit = Infinity;
  if (dx > 1e-8) tExit = Math.min(tExit, (hiX - x) / dx);
  else if (dx < -1e-8) tExit = Math.min(tExit, (loX - x) / dx);
  if (dy > 1e-8) tExit = Math.min(tExit, (hiY - y) / dy);
  else if (dy < -1e-8) tExit = Math.min(tExit, (loY - y) / dy);
  if (dz > 1e-8) tExit = Math.min(tExit, (hiZ - z) / dz);
  else if (dz < -1e-8) tExit = Math.min(tExit, (loZ - z) / dz);
  return Number.isFinite(tExit) ? tExit : -1;
}

function pointHitsRamp(b, x, y, z, pad, deckThickness) {
  if (x < b.minX - pad || x > b.maxX + pad || z < b.minZ - pad || z > b.maxZ + pad) return false;
  const sy = b.heightAt(x, z);
  return y <= sy + pad && y >= sy - deckThickness - pad;
}

function sweepCameraRamp(b, ox, oy, oz, dx, dy, dz, maxT, segLen, pad) {
  const boxH = (Number.isFinite(b.maxY) && Number.isFinite(b.minY)) ? (b.maxY - b.minY) : 0.45;
  const deckThickness = Math.min(0.65, Math.max(0.35, boxH));
  const samples = Math.max(2, Math.ceil((segLen * maxT) / 0.16));
  let prevT = 0;
  for (let s = 1; s <= samples; s++) {
    const t = (s / samples) * maxT;
    const sx = ox + dx * t;
    const sy = oy + dy * t;
    const sz = oz + dz * t;
    if (pointHitsRamp(b, sx, sy, sz, pad, deckThickness)) {
      let lo = prevT;
      let hi = t;
      for (let it = 0; it < 6; it++) {
        const mid = (lo + hi) * 0.5;
        if (pointHitsRamp(b, ox + dx * mid, oy + dy * mid, oz + dz * mid, pad, deckThickness)) hi = mid;
        else lo = mid;
      }
      return lo;
    }
    prevT = t;
  }
  return maxT;
}

function raycastCameraSolids(ox, oy, oz, tx, ty, tz, pad) {
  const dx = tx - ox, dy = ty - oy, dz = tz - oz;
  const segLen = Math.hypot(dx, dy, dz);
  if (segLen < 1e-4) return 1;
  const skin = Math.min(0.015, 0.02 / segLen);
  let bestT = 1;

  const cands = collectCameraCandidates(ox, oz, tx, tz, pad);
  for (let i = 0; i < cands.length; i++) {
    const b = cands[i];
    if (!cameraSolidBlocks(b)) continue;
    if (b.ramp && typeof b.heightAt === 'function') {
      const rampT = sweepCameraRamp(b, ox, oy, oz, dx, dy, dz, bestT, segLen, pad);
      if (rampT < bestT) bestT = Math.max(0, rampT - skin);
      continue;
    }
    const hit = slabHitAABB(
      ox, oy, oz, dx, dy, dz,
      b.minX - pad, b.maxX + pad,
      b.minY - pad, b.maxY + pad,
      b.minZ - pad, b.maxZ + pad
    );
    if (hit === -2) continue;
    if (hit === -1) {
      // Origin lies inside the padded shell: only block if heading into the raw solid box.
      const rawHit = slabHitAABB(ox, oy, oz, dx, dy, dz, b.minX, b.maxX, b.minY, b.maxY, b.minZ, b.maxZ);
      if (rawHit >= 0) bestT = 0;
    } else if (hit < bestT) {
      bestT = Math.max(0, hit - skin);
    }
  }

  for (let r = 0; r < driveableRamps.length; r++) {
    const rm = driveableRamps[r];
    if (!rm || typeof rm.heightAt !== 'function') continue;
    const rampT = sweepCameraRamp(rm, ox, oy, oz, dx, dy, dz, bestT, segLen, pad);
    if (rampT < bestT) bestT = Math.max(0, rampT - skin);
  }

  return bestT;
}

function depenetrateCameraPoint(ox, oy, oz, cx, cy, cz, pad) {
  let x = cx, y = cy, z = cz;
  for (let iter = 0; iter < 10; iter++) {
    x = Math.max(WORLD_BOUNDS.minX + pad, Math.min(WORLD_BOUNDS.maxX - pad, x));
    z = Math.max(WORLD_BOUNDS.minZ + pad, Math.min(WORLD_BOUNDS.maxZ - pad, z));
    if (swimState.active) {
      const bed = getWaterBedAt(x, z);
      if (bed !== null && y < bed + pad) y = bed + pad;
    } else if (!isPlayerUnderground()) {
      const th = terrainH(x, z);
      if (th > -90 && y < th + pad) y = th + pad;
    }
    const cands = collectCameraCandidates(x, z, x, z, pad);
    let moved = false;
    for (let i = 0; i < cands.length; i++) {
      const b = cands[i];
      if (!cameraSolidBlocks(b) || (b.ramp && typeof b.heightAt === 'function')) continue;
      const loX = b.minX - pad, hiX = b.maxX + pad;
      const loY = b.minY - pad, hiY = b.maxY + pad;
      const loZ = b.minZ - pad, hiZ = b.maxZ + pad;
      if (x <= loX || x >= hiX || y <= loY || y >= hiY || z <= loZ || z >= hiZ) continue;
      const adx = ox - x, ady = oy - y, adz = oz - z;
      const adist = Math.hypot(adx, ady, adz);
      const anchorInsideRaw = ox > b.minX && ox < b.maxX && oy > b.minY && oy < b.maxY && oz > b.minZ && oz < b.maxZ;
      if (adist > 0.02 && !anchorInsideRaw) {
        const tExit = slabExitT(x, y, z, adx, ady, adz, loX, hiX, loY, hiY, loZ, hiZ);
        if (tExit > 0 && tExit <= 1) {
          const pull = Math.min(1, tExit + Math.min(0.02, 0.01 / adist));
          x += adx * pull;
          y += ady * pull;
          z += adz * pull;
          moved = true;
          continue;
        }
      }
      const dMinX = x - loX, dMaxX = hiX - x;
      const dMinY = y - loY, dMaxY = hiY - y;
      const dMinZ = z - loZ, dMaxZ = hiZ - z;
      const m = Math.min(dMinX, dMaxX, dMinY, dMaxY, dMinZ, dMaxZ);
      if (m === dMinX) x = loX - 0.005;
      else if (m === dMaxX) x = hiX + 0.005;
      else if (m === dMinY) y = loY - 0.005;
      else if (m === dMaxY) y = hiY + 0.005;
      else if (m === dMinZ) z = loZ - 0.005;
      else z = hiZ + 0.005;
      moved = true;
    }
    if (!moved) break;
  }
  x = Math.max(WORLD_BOUNDS.minX + pad, Math.min(WORLD_BOUNDS.maxX - pad, x));
  z = Math.max(WORLD_BOUNDS.minZ + pad, Math.min(WORLD_BOUNDS.maxZ - pad, z));
  if (swimState.active) {
    const bed = getWaterBedAt(x, z);
    if (bed !== null && y < bed + pad) y = bed + pad;
  } else if (!isPlayerUnderground()) {
    const th = terrainH(x, z);
    if (th > -90 && y < th + pad) y = th + pad;
  }
  _camOut.x = x;
  _camOut.y = y;
  _camOut.z = z;
  return _camOut;
}

function resolveCameraPosition(ox, oy, oz, tx, ty, tz, pad = getCameraNearPad()) {
  const dx = tx - ox, dy = ty - oy, dz = tz - oz;
  const segLen = Math.hypot(dx, dy, dz);
  let bestT = segLen > 1e-4 ? raycastCameraSolids(ox, oy, oz, tx, ty, tz, pad) : 1;

  if (segLen > 1e-4 && bestT > 0) {
    const skin = Math.min(0.015, 0.02 / segLen);
    if (swimState.active) {
      const samples = Math.max(2, Math.ceil((segLen * bestT) / 0.25));
      let prevT = 0;
      for (let s = 1; s <= samples; s++) {
        const t = (s / samples) * bestT;
        const sx = ox + dx * t, sy = oy + dy * t, sz = oz + dz * t;
        const bed = getWaterBedAt(sx, sz);
        if (bed !== null && sy < bed + pad) {
          let lo = prevT, hi = t;
          for (let it = 0; it < 5; it++) {
            const mid = (lo + hi) * 0.5;
            const mb = getWaterBedAt(ox + dx * mid, oz + dz * mid);
            if (mb !== null && (oy + dy * mid) < mb + pad) hi = mid;
            else lo = mid;
          }
          bestT = Math.max(0, lo - skin);
          break;
        }
        prevT = t;
      }
    } else if (!isPlayerUnderground()) {
      const oTh = terrainH(ox, oz);
      const oClear = oTh <= -90 ? Infinity : oy - (oTh + pad);
      const samples = Math.max(2, Math.ceil((segLen * bestT) / 0.25));
      let prevT = 0;
      for (let s = 1; s <= samples; s++) {
        const t = (s / samples) * bestT;
        const sx = ox + dx * t, sy = oy + dy * t, sz = oz + dz * t;
        const th = terrainH(sx, sz);
        if (th > -90 && sy < th + pad && (sy - (th + pad)) < Math.min(0, oClear)) {
          let lo = prevT, hi = t;
          for (let it = 0; it < 5; it++) {
            const mid = (lo + hi) * 0.5;
            const mth = terrainH(ox + dx * mid, oz + dz * mid);
            if (mth > -90 && (oy + dy * mid) < mth + pad) hi = mid;
            else lo = mid;
          }
          bestT = Math.max(0, lo - skin);
          break;
        }
        prevT = t;
      }
    }
  }

  return depenetrateCameraPoint(ox, oy, oz, ox + dx * bestT, oy + dy * bestT, oz + dz * bestT, pad);
}

const armDrag = { yaw: null, pitch: 0, x: 0, y: 0 };

function updateArmDrag(dt) {
  const { yaw, pitch } = player;
  if (armDrag.yaw === null || !(dt > 0) || dt > 0.15) {
    armDrag.x = armDrag.y = 0;
  } else {
    const turn = yaw - armDrag.yaw;
    const dy = Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.cos(pitch);
    // Integrate a damped response to angular velocity over this frame.
    const decay = Math.exp(-14 * dt);
    const gain = 0.24 * (1 - decay) / (14 * dt);
    armDrag.y = THREE.MathUtils.clamp(armDrag.y * decay - dy * gain, -0.065, 0.065);
    armDrag.x = THREE.MathUtils.clamp(armDrag.x * decay - (pitch - armDrag.pitch) * gain, -0.045, 0.045);
  }
  armDrag.yaw = yaw;
  armDrag.pitch = pitch;
}

function resetFpWallTuck() {
  armDrag.yaw = null;
  _fpWallTuck = 0;
  fpRoot.position.set(0, 0, 0);
  fpRoot.rotation.set(0, 0, 0);
}

function updateFirstPersonWallTuck(dt) {
  if (!fpRoot.visible || gameState.thirdPerson || gameState.inCar || meteorDrop.active || cinematicRespawnActive || swimState.active || player.mantle.active || legBreak.active || _doorKick.timer > 0) {
    if (_fpWallTuck !== 0 || armDrag.yaw !== null) resetFpWallTuck();
    return;
  }
  const maxProbe = 0.78;
  _camFwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
  const cam = camera.position;
  const hitT = raycastCameraSolids(
    cam.x, cam.y, cam.z,
    cam.x + _camFwd.x * maxProbe,
    cam.y + _camFwd.y * maxProbe,
    cam.z + _camFwd.z * maxProbe,
    0.08
  );
  const hitDist = hitT * maxProbe;
  const target = hitDist < maxProbe ? THREE.MathUtils.clamp((maxProbe - hitDist) / 0.60, 0, 1) : 0;
  _fpWallTuck += (target - _fpWallTuck) * Math.min(1, (dt || 0.016) * 18);
  if (_fpWallTuck < 0.002 && target === 0) _fpWallTuck = 0;
  fpRoot.position.set(0, -0.16 * _fpWallTuck, 0);
  updateArmDrag(dt);
  const strength = (gameState.isAiming ? 0.2 : 1) * (1 - _fpWallTuck);
  fpRoot.rotation.set(-0.35 * _fpWallTuck + armDrag.x * strength, armDrag.y * strength, 0);
}

function nearPlaneCornerClipped(cx, cy, cz, cands) {
  const near = Math.max(0.02, camera.near || 0.1);
  const halfH = Math.tan(THREE.MathUtils.degToRad((camera.fov || 72) * 0.5)) * near;
  const halfW = halfH * (camera.aspect || (16 / 9));
  _camFwd.set(0, 0, -1).applyQuaternion(camera.quaternion);
  _camRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
  _camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
  const underground = isPlayerUnderground();
  for (let sy = -1; sy <= 1; sy += 2) {
    for (let sx = -1; sx <= 1; sx += 2) {
      const kx = cx + _camFwd.x * near + _camRight.x * halfW * sx + _camUp.x * halfH * sy;
      const ky = cy + _camFwd.y * near + _camRight.y * halfW * sx + _camUp.y * halfH * sy;
      const kz = cz + _camFwd.z * near + _camRight.z * halfW * sx + _camUp.z * halfH * sy;
      if (kx < WORLD_BOUNDS.minX || kx > WORLD_BOUNDS.maxX || kz < WORLD_BOUNDS.minZ || kz > WORLD_BOUNDS.maxZ) return true;
      if (swimState.active) {
        const bed = getWaterBedAt(kx, kz);
        if (bed !== null && ky < bed + 0.02) return true;
      } else if (!underground) {
        const th = terrainH(kx, kz);
        if (th > -90 && ky < th + 0.02) return true;
      }
      for (let i = 0; i < cands.length; i++) {
        const b = cands[i];
        if (!cameraSolidBlocks(b) || (b.ramp && typeof b.heightAt === 'function')) continue;
        if (kx > b.minX && kx < b.maxX && ky > b.minY && ky < b.maxY && kz > b.minZ && kz < b.maxZ) return true;
      }
    }
  }
  return false;
}

function enforceCameraClearance() {
  const cam = camera.position;
  const pad = getCameraNearPad();
  const ax = _camLastAnchor.valid ? _camLastAnchor.x : player.x;
  const ay = _camLastAnchor.valid ? _camLastAnchor.y : (player.y + (gameState.inCar ? 1.35 : (player.eyeHeight || 1.62)));
  const az = _camLastAnchor.valid ? _camLastAnchor.z : player.z;
  const safe = resolveCameraPosition(ax, ay, az, cam.x, cam.y, cam.z, pad);
  let cx = safe.x, cy = safe.y, cz = safe.z;

  const cands = collectCameraCandidates(cx, cz, cx, cz, pad + 0.35);
  for (let guard = 0; guard < 12; guard++) {
    if (!nearPlaneCornerClipped(cx, cy, cz, cands)) break;
    const dx = ax - cx, dy = ay - cy, dz = az - cz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 0.02) break;
    const step = Math.min(0.05, dist);
    cx += (dx / dist) * step;
    cy += (dy / dist) * step;
    cz += (dz / dist) * step;
  }
  cam.set(cx, cy, cz);
}

let showSuit;
let wasKingpinCutscene=false;
export function stepSimulation(dt, elapsed) {
  if (wearingSuit() && !showSuit) showSuit = fitSuit(playerRig);
  showSuit?.(wearingSuit());
  resetTreatmentPose();
  // The rider and chase camera must use the same simulation tick as the hull.
  if (swimState.jet) advanceJet(dt, elapsed);
  if (!cinematicRespawnActive && !gameState.introActive && !meteorDrop.active &&
      templeFrame(dt, playerRig, heldThird, heldLeftThird)) {
    fpRoot.visible = false;
    return;
  }
  if (updateKingpin(dt, playerRig)) {
    wasKingpinCutscene=true;
    updateBurstEffects(dt);
    updateZoneAndPrompts();
    fpRoot.visible = false;
    tpRig.visible = true;
    if (heldThird) heldThird.visible = false;
    if (heldLeftThird) heldLeftThird.visible = false;
    hooks.updateHUD();
    return;
  }
  if (wasKingpinCutscene) {
    wasKingpinCutscene=false;
    if (heldThird) heldThird.visible = true;
    if (heldLeftThird) heldLeftThird.visible = true;
  }
  if (cinematicRespawnActive) {
    stepTreatment(0, true);
    updateCinematicRespawn(dt);
    hooks.updateHUD();
    return;
  }
  if (gameState.introActive) {
    updateWakeup(dt);
    hooks.updateHUD();
    return;
  }
  for(const key of actionTimers) if(player[key]>0)player[key]=Math.max(0,player[key]-dt);
  // Movement resolves this frame's sprint after the camera targets are set.
  const wasSprinting = player.sprinting;
  player.sprinting = false;
  if(gameState.inCar || meteorDrop.active || cinematicRespawnActive || legBreak.active || swimState.active || climb.on || player.ragdoll || gameState.hp<=0){
    player.stepTime=player.combo=0;
  }
  updateDoorKick(dt);
  if (gameState.damageCooldown > 0) gameState.damageCooldown -= dt;
  if (gameState.speedBoostTimer > 0) gameState.speedBoostTimer -= dt;
  if (gameState.hp > 0 && gameState.hp < gameState.maxHp && gameState.damageCooldown <= 0) {
    gameState.hp = Math.min(gameState.maxHp, gameState.hp + 3.5 * dt);
  }
  if (meteorDrop.active) {
    wasSwimming = false;
    fpRoot.visible = false;
    tpRig.visible = true;
    meteorCore.visible = false;
    meteorDrop.timer += dt;
    const moveFwd = (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0) - (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0);
    const moveRight = (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0) - (keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0);
    const fastDive = Boolean(keys['ShiftLeft'] || keys['ShiftRight'] || keys['Space']);
    const sinYaw = Math.sin(player.yaw);
    const cosYaw = Math.cos(player.yaw);
    const sinPitch = Math.sin(player.pitch);
    const cosPitch = Math.cos(player.pitch);
    const fwdX = -sinYaw;
    const fwdZ = -cosYaw;
    const rightX = cosYaw;
    const rightZ = -sinYaw;
    const aimHorizMag = Math.max(0, cosPitch) * 46;
    const targetVx = (fwdX * moveFwd + rightX * moveRight) * 68 + fwdX * aimHorizMag * 0.72;
    const targetVz = (fwdZ * moveFwd + rightZ * moveRight) * 68 + fwdZ * aimHorizMag * 0.72;
    const targetVy = fastDive ? -74 : -31;
    const steerBlend = Math.min(1, dt * 6.5);
    meteorDrop.vx += (targetVx - meteorDrop.vx) * steerBlend;
    meteorDrop.vz += (targetVz - meteorDrop.vz) * steerBlend;
    meteorDrop.vy += (targetVy - meteorDrop.vy) * steerBlend;
    const meteorPosition = clampMeteorPosition(meteorDrop.x + meteorDrop.vx * dt, meteorDrop.z + meteorDrop.vz * dt);
    meteorDrop.x = meteorPosition.x;
    meteorDrop.z = meteorPosition.z;
    const prevMeteorY = meteorDrop.y;
    meteorDrop.y += meteorDrop.vy * dt;
    player.x = meteorDrop.x;
    player.y = meteorDrop.y;
    player.z = meteorDrop.z;

    _skydiveDiveBlend += ((fastDive ? 1 : 0) - _skydiveDiveBlend) * Math.min(1, dt * 8);
    const db = _skydiveDiveBlend;
    const horizSpd = Math.hypot(meteorDrop.vx, meteorDrop.vz);
    const desiredSkyYaw = horizSpd > 3.5 ? Math.atan2(-meteorDrop.vx, -meteorDrop.vz) : player.yaw;
    if (typeof player.bodyYaw !== 'number') player.bodyYaw = player.yaw;
    player.bodyYaw += wrapAngleDiff(desiredSkyYaw, player.bodyYaw) * Math.min(1, dt * 8);

    const flutterFreq = fastDive ? 26 : 16;
    const flutterAmp = fastDive ? 0.06 : 0.14;
    const wL = Math.sin(elapsed * flutterFreq) * flutterAmp;
    const wR = Math.sin(elapsed * flutterFreq + 1.9) * flutterAmp;

    tpRig.position.set(player.x, player.y + 0.35, player.z);
    tpRig.rotation.set(0, player.bodyYaw, 0);
    tpHip.scale.y = 1;
    tpHip.position.y = 0.90;
    tpHip.rotation.x = THREE.MathUtils.lerp(-1.38, -2.52, db);
    tpHip.rotation.z = THREE.MathUtils.clamp(-moveRight * 0.28, -0.35, 0.35);
    tpTorso.rotation.set(THREE.MathUtils.lerp(-0.22, 0.06, db), 0, 0);
    tpHead.rotation.set(THREE.MathUtils.lerp(0.68, 0.85, db), 0, 0);

    tpArmL.rotation.set(
      THREE.MathUtils.lerp(1.25 + wL, -0.25 + wL * 0.5, db),
      0,
      THREE.MathUtils.lerp(-0.98, -0.16, db)
    );
    tpArmR.rotation.set(
      THREE.MathUtils.lerp(1.25 + wR, -0.25 + wR * 0.5, db),
      0,
      THREE.MathUtils.lerp(0.98, 0.16, db)
    );
    tpElbowL.rotation.x = THREE.MathUtils.lerp(0.85 + wL * 0.5, 0.16, db);
    tpElbowR.rotation.x = THREE.MathUtils.lerp(0.85 + wR * 0.5, 0.16, db);

    tpLegL.rotation.set(
      THREE.MathUtils.lerp(-0.36 + wR * 0.45, -0.06, db),
      0,
      THREE.MathUtils.lerp(-0.18, -0.04, db)
    );
    tpLegR.rotation.set(
      THREE.MathUtils.lerp(-0.36 + wL * 0.45, -0.06, db),
      0,
      THREE.MathUtils.lerp(0.18, 0.04, db)
    );
    tpKneeL.rotation.x = -(THREE.MathUtils.lerp(0.74, 0.10, db));
    tpKneeR.rotation.x = -(THREE.MathUtils.lerp(0.74, 0.10, db));

    const timeToImpact = Math.max(0.05, (meteorDrop.y - 0.18) / Math.max(12, Math.abs(meteorDrop.vy)));
    const predictedPosition = clampMeteorPosition(
      meteorDrop.x + meteorDrop.vx * timeToImpact * 0.55,
      meteorDrop.z + meteorDrop.vz * timeToImpact * 0.55,
      _predPosOut
    );
    const predX = predictedPosition.x;
    const predZ = predictedPosition.z;
    meteorReticleSurfaceTimer -= dt;
    const targetDx = predX - meteorReticleSurfaceX;
    const targetDz = predZ - meteorReticleSurfaceZ;
    if (meteorReticleSurfaceTimer <= 0 || targetDx * targetDx + targetDz * targetDz > 4) {
      meteorReticleSurfaceY = computeSupportFloor(predX, predZ, 90, 0.5);
      meteorReticleSurfaceX = predX;
      meteorReticleSurfaceZ = predZ;
      meteorReticleSurfaceTimer = 0.1;
    }
    meteorReticle.visible = true;
    meteorReticle.position.set(predX, meteorReticleSurfaceY + 0.08, predZ);
    meteorReticle.rotation.y += dt * 2.5;
    const pulseScale = 1 + Math.sin(elapsed * 10) * 0.12;
    if (meteorReticle.children[0]) meteorReticle.children[0].scale.setScalar(pulseScale);
    const targetLabelEl = getEl('meteor-target-label');
    if (targetLabelEl) {
      const locTag = biomeAt(predX,predZ) === 'desert' ? 'REDROCK DESERT'
        : predZ < -72 ? 'DOWNTOWN SKYSCRAPERS'
        : (predX >= 140 || (predZ >= 87 && predZ <= 109)) ? 'I-88 FREEWAY'
        : 'SUNNYVALE CITY';
      targetLabelEl.textContent = `TARGET: ${locTag} (${Math.round(predX)}, ${Math.round(predZ)}) â€¢ ALT ${Math.max(0, Math.round(meteorDrop.y))}M`;
    }

    meteorGroup.visible = true;
    meteorGroup.position.set(player.x, player.y + 0.95, player.z);
    meteorGroup.lookAt(
      player.x + meteorDrop.vx * 0.25,
      player.y + 0.95 + meteorDrop.vy * 0.25,
      player.z + meteorDrop.vz * 0.25
    );
    const flamePulse = 1 + Math.sin(elapsed * 31) * 0.12 + Math.random() * 0.08;
    const flameStretch = (fastDive ? 1.55 : 0.95) * flamePulse;
    for (let i = 0; i < meteorFlame.children.length; i++) {
      meteorFlame.children[i].scale.set(1, flameStretch, 1);
      meteorFlamePlanes[i].rotation.y += dt * (2.6 + i * 1.9);
    }
    flameMat.opacity = 0.84 + Math.sin(elapsed * 23) * 0.12;

    const velLen = Math.hypot(meteorDrop.vx, meteorDrop.vy, meteorDrop.vz) || 1;
    const trailRate = fastDive ? 55 : 38;
    _skydiveTrailAccum += dt * trailRate;
    while (_skydiveTrailAccum >= 1) {
      _skydiveTrailAccum -= 1;
      spawnSkydiveFlameNode(
        player.x - (meteorDrop.vx / velLen) * 0.75,
        player.y + 0.95 - (meteorDrop.vy / velLen) * 0.75,
        player.z - (meteorDrop.vz / velLen) * 0.75,
        meteorDrop.vx,
        meteorDrop.vy,
        meteorDrop.vz,
        fastDive
      );
    }
    stepSkydiveFlameTrail(dt);

    const diveFov = fastDive ? 90 : 76;
    if (Math.abs(camera.fov - diveFov) > 0.2) {
      camera.fov += (diveFov - camera.fov) * Math.min(1, dt * 8);
      camera.updateProjectionMatrix();
    }
    const camBackDist = 6.2;
    const camOffsetX = sinYaw * cosPitch * camBackDist;
    const camOffsetY = -sinPitch * camBackDist + 2.1;
    const camOffsetZ = cosYaw * cosPitch * camBackDist;
    const meteorAnchorY = player.y + 1.0;
    const safeMeteorCam = resolveCameraPosition(
      player.x, meteorAnchorY, player.z,
      player.x + camOffsetX, player.y + camOffsetY, player.z + camOffsetZ
    );
    _camLastAnchor.x = player.x; _camLastAnchor.y = meteorAnchorY; _camLastAnchor.z = player.z; _camLastAnchor.valid = true;
    camera.position.set(safeMeteorCam.x, safeMeteorCam.y, safeMeteorCam.z);
    camera.lookAt(
      player.x - sinYaw * 12,
      Math.max(0.2, player.y + sinPitch * 12 - 3.2),
      player.z - cosYaw * 12
    );
    enforceCameraClearance();
    const surfaceAtMeteor = computeSupportFloor(
      player.x,
      player.z,
      Math.max(prevMeteorY, player.y) + 1.2,
      0.5
    );
    if (player.y <= surfaceAtMeteor + 0.2) {
      meteorDrop.active = false;
      meteorGroup.visible = false;
      meteorCore.visible = true;
      meteorReticle.visible = false;
      tpHip.rotation.set(0, 0, 0);
      tpTorso.rotation.set(0, 0, 0);
      tpHead.rotation.set(0, 0, 0);
      tpLegL.rotation.z = 0;
      tpLegR.rotation.z = 0;
      hasPlayerLanded = true;
      fpRoot.visible = !gameState.thirdPerson;
      refreshFlashlightBeam();
      tpRig.visible = Boolean(gameState.thirdPerson);
      const aimBanner = getEl('meteor-aim-banner');
      if (aimBanner) aimBanner.style.display = 'none';
      player.y = surfaceAtMeteor;
      player.vy = 0;
      player.grounded = true;
      player.peakAirY = surfaceAtMeteor;
      player._airTime = 0;
      player.lastSafe = { x: player.x, y: player.y, z: player.z };
      player.pitch = -0.04;
      camera.fov = 72;
      camera.updateProjectionMatrix();
      sfx.meteorImpact();
      forceChunkUpdateAt(player.x, player.z);
      meteorDrop.cameraShake = 0.72;
      flashEdge('rgba(249, 115, 22, 0.65)');
      const impactWb = getWaterBodyAt(player.x, player.z);
      const impactSurf = impactWb ? getWaterHeightAt(player.x, player.z, elapsed) : null;
      const waterImpact = impactWb && impactSurf !== null && surfaceAtMeteor < impactSurf - 0.25;
      spawnParticles(player.x, player.y + 0.4, player.z, 0xf97316, 10, 14.0);
      spawnParticles(player.x, player.y + 0.4, player.z, 0xfacc15, 7, 12.0);
      spawnParticles(player.x, player.y + 0.4, player.z, 0x44403c, 6, 10.0);
      if (waterImpact) {
        player.y = impactSurf - 0.86;
        player.vy = -1.2;
        player.grounded = false;
        player.peakAirY = player.y;
        spawnParticles(player.x, impactSurf + 0.25, player.z, 0xe0f2fe, 10, 13.0);
        spawnParticles(player.x, impactSurf + 0.1, player.z, 0x38bdf8, 7, 9.0);
        pushFeed('SKYDIVE SPLASHDOWN â€” RIGHT INTO THE WATER', 'border-l-cyan-400');
      } else {
        _craterMesh.position.set(player.x, player.y + 0.035, player.z);
        _craterMesh.visible = true;
        pushFeed('SKYDIVE TOUCHDOWN â€” LANDED AT YOUR TARGET!', 'border-l-amber-400');
      }
      _shockwaveMesh.position.set(player.x, (waterImpact ? impactSurf : player.y) + 0.06, player.z);
      _shockwaveMesh.scale.set(1, 1, 1);
      _shockwaveMesh.material.opacity = 0.9;
      _shockwaveMesh.visible = true;
      meteorDrop.shockwaveLife = 0.65;
      for (let i = 0; i < lampPosts.length; i++) {
        const lp = lampPosts[i];
        const ldx = lp.x - player.x, ldz = lp.z - player.z;
        if (lp.state === 'standing' && ldx * ldx + ldz * ldz < 132.25) {
          knockOverLamppost(lp, Math.atan2(ldx, ldz), 4.2);
        }
      }
    }
    stepParticles(dt);
    updateZoneAndPrompts();
    hooks.updateHUD();
    return;
  }
  stepSkydiveFlameTrail(dt);
  if (_shockwaveMesh.visible) {
    meteorDrop.shockwaveLife -= dt;
    const sc = 1 + (0.65 - meteorDrop.shockwaveLife) * 26;
    _shockwaveMesh.scale.set(sc, sc, 1);
    _shockwaveMesh.material.opacity = Math.max(0, meteorDrop.shockwaveLife / 0.65);
    if (meteorDrop.shockwaveLife <= 0) {
      _shockwaveMesh.visible = false;
    }
  }
  if (meteorDrop.cameraShake > 0) {
    meteorDrop.cameraShake = Math.max(0, meteorDrop.cameraShake - dt);
  }
  if (gameState.dialogueTimer > 0) {
    gameState.dialogueTimer -= dt;
    if (gameState.dialogueTimer <= 0) {
      const dlgEl = getEl('npc-dialogue');
      if (dlgEl) dlgEl.style.display = 'none';
    }
  }
  if (legBreak.active) {
    legBreak.t += dt;
    if (legBreak.t >= legBreak.dur) {
      clearLegBreak();
      pushFeed('BACK ON YOUR FEET â€” WALK IT OFF', 'border-l-emerald-400');
    }
  }
  if (
    inputState.isPrimaryFireHeld &&
    !gameState.inCar &&
    player.attackTimer <= 0 &&
    gameState.activeRightWeapon === 'hotdog_shooter' &&
    !gameState.weaponWheelOpen &&
    !gameState.inventoryOpen &&
    !gameState.mapOpen &&
    !gameState.settingsOpen &&
    !legBreak.active
  ) {
    if (gameState.hotdogAmmo > 0) {
      triggerRightHandAttack();
    } else {
      inputState.isPrimaryFireHeld = false;
      sfx.uiClick();
      pushFeed('OUT OF SAUSAGES! REFILL AT AURA HOTDOGS OR PLAZA CART', 'border-l-rose-500');
    }
  }
  updateBatChargeState(dt);
  updatePunchChargeState(dt);
  if (player.attackTimer > 0) {
    player.attackTimer = Math.max(0, player.attackTimer - dt);
    const progress = 1 - player.attackTimer / Math.max(0.001, player.attackDuration);
    const hitAt = _bat.swingActive
      ? (_bat.swingStartWindup > 0.12 ? 0.22 : 0.34)
      : _punch.swingActive
      ? (_punch.swingStartWindup > 0.14 ? 0.19 : 0.30)
      : 0.42;
    if (_punch.swingActive && !_punch.kickApplied && progress >= hitAt - 0.04) {
      _punch.kickApplied = true;
      _punch.camPitch = 0.022 + _punch.swingPower * 0.032;
    }

    if (player.attackTimer <= 0 && _bat.swingActive) {
      _bat.swingActive = false;
      _bat.swingStartWindup = 0;
      _bat.swingPower = 0;
      player._batChargePower = 0;
    }
    if (player.attackTimer <= 0 && _punch.swingActive) {
      _punch.swingActive = false;
      _punch.swingStartWindup = 0;
      _punch.swingPower = 0;
      player._punchChargePower = 0;
    }
  }
  if (player.leftUseTimer > 0) {
    player.leftUseTimer = Math.max(0, player.leftUseTimer - dt);
  }
  const aimingWeapon = RIGHT_WEAPONS[gameState.activeRightWeapon];
  const ridden = gameState.inCar && vehicles[gameState.activeCarIndex];
  const speedFov = ridden ? 23 * THREE.MathUtils.smoothstep(Math.abs(ridden.speed), 4, 68) : 0;
  const nitroFov = ridden?.nitroActive && !gameState.isPassenger ? 12 : 0;
  const batFovPull = _bat.charging ? (_bat.windup * 4.5 + _bat.charge * 1.5) : 0;
  const punchFovPull = _punch.charging ? (_punch.windup * 3.8 + _punch.charge * 2.0) : 0;
  const targetFov = (!gameState.inCar && gameState.isAiming && aimingWeapon?.isRanged)
    ? (gameState.activeRightWeapon === 'hotdog_shooter' ? 34 : gameState.activeRightWeapon === 'ak47' ? 46 : 52)
    : ((gameState.inCar ? 76 + speedFov + nitroFov : wasSprinting ? 73.5 : 72) - batFovPull - punchFovPull);
  if (Math.abs(camera.fov - targetFov) > 0.15) {
    camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 12);
    camera.updateProjectionMatrix();
  }

  if (vehicleHandsActive && (gameState.thirdPerson || !(swimState.jet || hasCarHands(ridden) || (ridden?.isBicycle && !ridden.entryAnim)))) {
    fpLeft.fist.scale.z = fpRight.fist.scale.z = 1;
    fpLeft.pivot.scale.set(1, 1, 1);
    fpRight.pivot.scale.set(1, 1, 1);
    fpLeft.itemMount.visible = fpRight.itemMount.visible = !isCarryingPawnItem();
    if (heldThird) heldThird.visible = !isCarryingPawnItem();
    if (heldLeftThird) heldLeftThird.visible = !isCarryingPawnItem();
    vehicleHandsActive = false;
  }
  if (gameState.inCar) {
    wasSwimming = false;
    fpRoot.visible = false;
    tpRig.visible = false;
    resetFpWallTuck();
    _camLastAnchor.valid = false;
    stepVehicleDriving(dt, elapsed);
    const bike = vehicles[gameState.activeCarIndex];
    if (gameState.thirdPerson) {
      const showItems = !bike?.entryAnim?.pull && !isCarryingPawnItem();
      if (heldThird) heldThird.visible = showItems;
      if (heldLeftThird) heldLeftThird.visible = showItems;
    }
    if (bike?.isBicycle && !bike.entryAnim) {
      if (gameState.thirdPerson) {
        poseBikeRider(bike, playerRig);
      } else {
        fpRoot.visible = true;
        fpRoot.position.set(0, 0, 0);
        fpRoot.rotation.set(0, 0, 0);
        fpLeft.itemMount.visible = fpRight.itemMount.visible = false;
        poseBikeHands(bike, camera, fpLeft, fpRight);
        vehicleHandsActive = true;
      }
    }
  } else {
    sfx.updateEngine(false, 0, false);
    if (swimState.active && !wasSwimming) {
      swimPitch = 0;
      player.landingDip = 0.15;
      player.crouching = false;
      player.slideTimer = 0;
      player.airSlideReady = false;
    }
    wasSwimming = swimState.active;
    if (player.mantle.active) {
      player.mantle.timer += dt;
      const duration = player.mantle.duration || 0.45;
      const t = Math.min(1, player.mantle.timer / duration);
      const ease = t * t * (3 - 2 * t);
      if(player.mantle.vault){
        const [x,y,z]=vaultPose(player.mantle,t);
        if(roomAt(x,y,z,t===1?player.height:1.55)){
          player.x=x;player.y=y;player.z=z;
          if(t===1){player.pvx=player.mantle.carryX;player.pvz=player.mantle.carryZ;player.landingDip=.065;}
        }else{
          player.mantle.active=false;player.pvx=player.pvz=0;player.grounded=false;
        }
      }else{
      player.x = player.mantle.startX + (player.mantle.endX - player.mantle.startX) * ease;
      player.z = player.mantle.startZ + (player.mantle.endZ - player.mantle.startZ) * ease;
      player.y = player.mantle.startY + (player.mantle.endY - player.mantle.startY) * ease + Math.sin(t * Math.PI) * 0.42;
      }
      if (t >= 1 && player.mantle.active) {
        player.mantle.active = false;
        player.y = player.mantle.endY;
        player.grounded = true;
        player.peakAirY = player.y;
      }
    } else if (swimState.active) {
      resetRagdollRoll();
      player.crouching = false;
      player.slideTimer = 0;
      player.airSlideReady = false;
      player.ragdoll = false;
      player.grounded = false;
      player.coyote = 0;
      player.pvx = swimState.vx;
      player.pvz = swimState.vz;
      player.peakAirY = player.y;
      player.walkCycle = swimState.strokePhase;
    } else if (_ragRoll.active) {
      player.ragdoll = true;
      player.grounded = false;
      player.crouching = false;
      player.slideTimer = 0;
      player.airSlideReady = false;
      player.coyote = 0;
      player._airTime = (player._airTime || 0) + dt;
      _ragRoll.age += dt;
      _ragRoll.lastImpactDmgT = Math.max(0, _ragRoll.lastImpactDmgT - dt);

      const prevX = player.x;
      const prevY = player.y;
      const prevZ = player.z;
      const wbRoll = getWaterBodyAt(player.x, player.z);
      const surfRoll = wbRoll ? getWaterHeightAt(player.x, player.z, elapsed) : null;
      const bedRoll = wbRoll ? getWaterBedAt(player.x, player.z) : null;
      const inWaterRoll = wbRoll !== null && surfRoll !== null && bedRoll !== null && (surfRoll - bedRoll) > 0.22;

      if (_ragRoll.onSlope) {
        const gSlope = 21.5;
        const nx = _ragRoll.nx, ny = _ragRoll.ny, nz = _ragRoll.nz;
        _ragRoll.vx += gSlope * ny * nx * dt;
        _ragRoll.vy -= gSlope * (1 - ny * ny) * dt;
        _ragRoll.vz += gSlope * ny * nz * dt;
        const slopeTan = Math.hypot(nx, nz) / Math.max(0.05, ny);
        const dragRate = slopeTan >= RAG_SLOPE_KEEP ? 0.38 : 2.35;
        const drag = Math.exp(-dragRate * dt);
        _ragRoll.vx *= drag;
        _ragRoll.vy *= drag;
        _ragRoll.vz *= drag;
      } else {
        _ragRoll.vy -= 21.0 * dt;
        const airDrag = Math.exp(-0.18 * dt);
        _ragRoll.vx *= airDrag;
        _ragRoll.vz *= airDrag;
      }

      const maxRollHoriz = 22.0;
      const hSpdPre = Math.hypot(_ragRoll.vx, _ragRoll.vz);
      if (hSpdPre > maxRollHoriz) {
        const sc = maxRollHoriz / hSpdPre;
        _ragRoll.vx *= sc;
        _ragRoll.vz *= sc;
      }

      resolvePlayerOverlap(player, 1.0, player.radius);
      const nextX = player.x + _ragRoll.vx * dt;
      const nextZ = player.z + _ragRoll.vz * dt;
      if (!collidesHorizontally(nextX, player.z, player.y + 0.25, 0.90, player.radius)
        && !collidesWithVehicle(nextX, player.z, player.y + 0.25, 0.90, player.radius)) {
        player.x = nextX;
      } else {
        _ragRoll.vx *= -0.35;
      }
      if (!collidesHorizontally(player.x, nextZ, player.y + 0.25, 0.90, player.radius)
        && !collidesWithVehicle(player.x, nextZ, player.y + 0.25, 0.90, player.radius)) {
        player.z = nextZ;
      } else {
        _ragRoll.vz *= -0.35;
      }
      player.y += _ragRoll.vy * dt;

      if (inWaterRoll && player.y <= surfRoll - 0.15) {
        spawnParticles(player.x, surfRoll + 0.1, player.z, 0xe0f2fe, 12, 6.0);
        resetRagdollRoll();
        player.vy = -1.8;
        player.pvx = 0;
        player.pvz = 0;
        player.ragdoll = false;
        player.grounded = false;
        player.peakAirY = player.y;
      } else {
        const wasOnSlope = _ragRoll.onSlope;
        const supY = computeSupportFloor(player.x, player.z, prevY + 0.45, player.radius);
        const tn = sampleTerrainNormal(player.x, player.z, supY);
        const stickPad = wasOnSlope ? 0.38 : 0.04;
        if (player.y <= supY + stickPad && _ragRoll.vy <= 0.8) {
          const vn = _ragRoll.vx * tn.nx + _ragRoll.vy * tn.ny + _ragRoll.vz * tn.nz;
          if (vn < -7.5 && _ragRoll.lastImpactDmgT <= 0) {
            const bumpDmg = Math.min(24, Math.max(4, (-vn - 5.5) * 2.0));
            _ragRoll.lastImpactDmgT = 0.55;
            sfx.hit();
            spawnParticles(player.x, supY + 0.18, player.z, 0x9ca3af, 10, 5.5);
            applyPlayerDamage(bumpDmg, 'TUMBLE IMPACT');
          }
          if (_ragRoll.active) {
            const bounce = (-vn > 10.5) ? 0.25 : (-vn > 5.5 ? 0.14 : 0.0);
            if (vn < 0) {
              _ragRoll.vx -= (1 + bounce) * vn * tn.nx;
              _ragRoll.vy -= (1 + bounce) * vn * tn.ny;
              _ragRoll.vz -= (1 + bounce) * vn * tn.nz;
            }
            const vnAfter = _ragRoll.vx * tn.nx + _ragRoll.vy * tn.ny + _ragRoll.vz * tn.nz;
            if (vnAfter > 1.75 && !wasOnSlope) {
              _ragRoll.onSlope = false;
              player.y = supY + 0.06;
            } else {
              _ragRoll.onSlope = true;
              player.y = supY + 0.02;
              const proj = _ragRoll.vx * tn.nx + _ragRoll.vy * tn.ny + _ragRoll.vz * tn.nz;
              _ragRoll.vx -= proj * tn.nx;
              _ragRoll.vy -= proj * tn.ny;
              _ragRoll.vz -= proj * tn.nz;
            }
            _ragRoll.nx = tn.nx;
            _ragRoll.ny = tn.ny;
            _ragRoll.nz = tn.nz;
          }
        } else {
          _ragRoll.onSlope = false;
        }

        if (_ragRoll.active) {
          const movedSpd = Math.hypot(player.x - prevX, player.y - prevY, player.z - prevZ) / Math.max(0.001, dt);
          const horizSpd = Math.hypot(_ragRoll.vx, _ragRoll.vz);
          if (horizSpd > 0.6) {
            const targetYaw = Math.atan2(-_ragRoll.vx, -_ragRoll.vz);
            _ragRoll.yawDir += wrapAngleDiff(targetYaw, _ragRoll.yawDir) * Math.min(1, dt * 8);
          }
          _ragRoll.spinRate = Math.max(1.8, Math.min(13.5, Math.hypot(horizSpd, _ragRoll.vy * 0.45) * 1.15));
          _ragRoll.spin += _ragRoll.spinRate * dt;
          _ragRoll.camRoll = Math.sin(_ragRoll.spin * 0.72) * Math.min(0.65, 0.20 + horizSpd * 0.04);
          _ragRoll.camPitch = Math.sin(_ragRoll.spin) * Math.min(0.32, 0.12 + horizSpd * 0.018);

          if (_ragRoll.onSlope && horizSpd > 1.8) {
            _ragRoll.dustT -= dt;
            if (_ragRoll.dustT <= 0) {
              _ragRoll.dustT = 0.08;
              spawnParticles(player.x, player.y + 0.15, player.z, 0x9ca3af, 3, 2.5 + horizSpd * 0.2);
            }
          }

          if (movedSpd < 0.55) _ragRoll.stuckT += dt;
          else _ragRoll.stuckT = 0;

          const flatEnough = !tn.isTerrain || tn.slope < RAG_SLOPE_KEEP;
          const canStop = (flatEnough && _ragRoll.onSlope && horizSpd < 1.65 && _ragRoll.age > 0.30)
            || (_ragRoll.stuckT > 0.90)
            || (_ragRoll.age > 14.0 && flatEnough);
          if (canStop) {
            const totalDrop = _ragRoll.totalFallStartY - supY;
            resetRagdollRoll();
            player.y = supY;
            player.vy = 0;
            player.pvx = 0;
            player.pvz = 0;
            player.grounded = true;
            player.peakAirY = supY;
            player.ragdoll = false;
            player._airTime = 0;
            player.landingDip = Math.min(0.24, Math.max(0.10, totalDrop * 0.03));
            if (totalDrop > LEG_BREAK_FALL && !inWaterRoll && gameState.hp > 0) {
              triggerLegBreak(Math.min(totalDrop, LEG_BREAK_FALL + 6));
            }
          } else {
            player.pvx = _ragRoll.vx;
            player.pvz = _ragRoll.vz;
            player.vy = _ragRoll.vy;
          }
        }
      }
    } else if (gameState.gorillaForm && swingFrame(dt)) {
      player._airTime=0;
    } else {
      if (player.grounded) player._airTime = 0;
      else player._airTime = (player._airTime || 0) + dt;
      player.ragdoll = !gameState.tigerForm && !gameState.gorillaForm && !player.grounded && !legBreak.active
        && player.vy < -6.5 && (player.peakAirY - player.y) > 4.5;
      const locked = legBreak.active || player.ragdoll;
      const eva = outsideHabitat(player.x, player.z);
      const realFall = (player._airTime || 0) > 0.2;
      player.jumpBuffer=Math.max(0,(player.jumpBuffer||0)-dt);
      const crouchInput = !locked && Boolean(keys['KeyC'] || keys['ControlLeft']);
      const canStand = !collidesHorizontally(player.x, player.z, player.y, player.height, player.radius)
        && !collidesWithVehicle(player.x, player.z, player.y, player.height, player.radius);
      if (!crouchInput) {
        player.crouchJumped = false;
      }
      if(!locked && player.jumpBuffer>0 && (player.grounded||player.coyote>0) && gameState.stamina>=5) {
        player.jumpBuffer=0;player.vy=eva ? 2.35 : gameState.tigerForm ? 19 : gameState.gorillaForm ? 15.5 : levelData.params.player.jumpForce;player.grounded=false;
        player.coyote=0;gameState.stamina-=5;player.peakAirY=player.y;
      } else if (crouchInput && !player.crouchJumped) {
        player.crouching = true;
      } else if (!crouchInput && canStand) {
        player.crouching = false;
      }
      const moveFwd = locked ? 0 : (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0) - (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0);
      const moveRight = locked ? 0 : (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0) - (keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0);
      const shiftHeld = Boolean(keys['ShiftLeft'] || keys['ShiftRight']);
      if (!shiftHeld) {
        player.sprintExhausted = false;
      }
      const wantsSprint = !locked && shiftHeld && !player.sprintExhausted && moveFwd > 0 && !player.crouching && !gameState.isAiming && gameState.stamina > 0;
      if (wantsSprint) {
        gameState.stamina = Math.max(0, gameState.stamina - 8.5 * dt);
        if (gameState.stamina <= 0) {
          player.sprintExhausted = true;
        }
        player.sprintCycle += dt * 15.5;
      } else {
        const regenRate = player.crouching ? 48.0 : 16.0;
        gameState.stamina = Math.min(200, gameState.stamina + regenRate * dt);
        player.sprintCycle = 0;
      }
      player.sprinting = Boolean(wantsSprint && !climb.on && player.grounded && !player.sprintExhausted && gameState.stamina > 0);
      const wbHere = getWaterBodyAt(player.x, player.z);
      const waterSurf = wbHere ? getWaterHeightAt(player.x, player.z, elapsed) : null;
      const wadeDepth = (wbHere && waterSurf !== null) ? Math.max(0, waterSurf - player.y) : 0;
      const wadeFactor = wbHere ? (1 - Math.min(1, wadeDepth / 0.85) * 0.25) : 1;
      const boost = gameState.speedBoostTimer > 0 ? 1.25 : 1.0;
      const pp_ = levelData?.params?.player || { moveSpeed: 4.7, sprintMultiplier: 1.5 };
      const msScale = pp_.moveSpeed / 4.7;
      const speed = locked ? 0 : (player.crouching ? 2.6 * msScale : gameState.isAiming ? 3.2 * msScale : wantsSprint ? (gameState.tigerForm ? TIGER_SPRINT_SPEED : pp_.moveSpeed * pp_.sprintMultiplier) : pp_.moveSpeed) * boost * wadeFactor * (gameState.gorillaForm ? 1.85 : 1);
      const sinYaw = Math.sin(player.yaw);
      const cosYaw = Math.cos(player.yaw);
      const fwdX = -sinYaw;
      const fwdZ = -cosYaw;
      const rightX = cosYaw;
      const rightZ = -sinYaw;
      let vx = fwdX * moveFwd + rightX * moveRight;
      let vz = fwdZ * moveFwd + rightZ * moveRight;
      const len = Math.hypot(vx, vz);
      let tvx = 0, tvz = 0;
      if (len > 0.001) {
        tvx = (vx / len) * speed;
        tvz = (vz / len) * speed;

      }
      const grip = player.grounded ? surfaceGrip(player.x, player.z) * (len > 0.001 ? 1 : 1.25) : (len > 0.001 ? 2.2 : 0.4);
      const gripAlpha = 1-Math.exp(-grip*dt*1.15);
      player.pvx = (player.pvx || 0) + (tvx - (player.pvx || 0)) * gripAlpha;
      player.pvz = (player.pvz || 0) + (tvz - (player.pvz || 0)) * gripAlpha;
      if (legBreak.active) {
        player.pvx = 0; player.pvz = 0;
      } else if (player.ragdoll) {
        const ragAirDrag = Math.exp(-0.35 * dt);
        player.pvx = (player.pvx || 0) * ragAirDrag;
        player.pvz = (player.pvz || 0) * ragAirDrag;
      }
      const horizSpeed = Math.hypot(player.pvx || 0, player.pvz || 0);
      if (!player.grounded) {
        if (!locked && player.crouching && horizSpeed > 1.8) {
          player.airSlideReady = true;
          player.airSlideSpeed = Math.max(horizSpeed * 1.3, 7.5);
          player.airSlideDirX = (player.pvx || 0) / horizSpeed;
          player.airSlideDirZ = (player.pvz || 0) / horizSpeed;
        }
      } else {
        if (!locked && player.crouching && player.airSlideReady) {
          player.slideTimer = 0.65;
          player.slideVx = player.airSlideDirX * player.airSlideSpeed;
          player.slideVz = player.airSlideDirZ * player.airSlideSpeed;
          player.airSlideReady = false;
          sfx.mantle();
          spawnParticles(player.x, player.y + 0.1, player.z, 0xd1d5db, 10, 4.0);
        } else if (!player.crouching) {
          player.airSlideReady = false;
        }
      }
      if (player.slideTimer > 0) {
        player.slideTimer -= dt;
        player.pvx = player.slideVx;
        player.pvz = player.slideVz;
        const slideDecay = Math.exp(-2.2 * dt);
        player.slideVx *= slideDecay;
        player.slideVz *= slideDecay;
        if (player.grounded && Math.random() < 0.35) {
          spawnParticles(player.x, player.y + 0.05, player.z, 0x9ca3af, 2, 1.5);
        }
      }
      player.strideX=player.x;player.strideZ=player.z;
      if(player.stepTime>0 && dt>0){
        const d=Math.min(dt,player.stepTime)*9.2;
        const x=player.x+d*player.stepX,z=player.z+d*player.stepZ;
        const y=computeSupportFloor(x,z,player.y,.12);
        if(!player.grounded || player.crouching || Math.abs(y-player.y)>.26 || !roomAt(x,y,z) || getWaterBodyAt(x,z)){
          player.stepTime=0;player.pvx=player.pvz=0;
        }else{
          player.pvx=d*player.stepX/dt;player.pvz=d*player.stepZ/dt;player.stepTime-=d/9.2;
          if(player.stepTime<.00001)player.stepTime=0;
        }
      }
      vx = player.pvx; vz = player.pvz;
      const bodyH = player.crouching ? 1.22 : player.height;
      resolvePlayerOverlap(player, bodyH, player.radius);
      const nextX = player.x + vx * dt;
      const nextZ = player.z + vz * dt;
      if(player.stepTime===0 && player.stepCD>.58){player.pvx*=.38;player.pvz*=.38;}
      const stepH = 0.42;
      if (!collidesHorizontally(nextX, player.z, player.y, bodyH, player.radius)
        && !collidesWithVehicle(nextX, player.z, player.y, bodyH, player.radius)) {
        player.x = nextX;
      } else if (player.grounded
        && !collidesHorizontally(nextX, player.z, player.y + stepH, bodyH - stepH, player.radius)
        && !collidesWithVehicle(nextX, player.z, player.y + stepH, bodyH - stepH, player.radius)) {
        player.x = nextX;
        player.y = Math.max(player.y, computeSupportFloor(player.x, player.z, player.y + stepH, player.radius));
        player.vy = 0;
      } else {
        player.pvx = 0;
      }
      if (!collidesHorizontally(player.x, nextZ, player.y, bodyH, player.radius)
        && !collidesWithVehicle(player.x, nextZ, player.y, bodyH, player.radius)) {
        player.z = nextZ;
      } else if (player.grounded
        && !collidesHorizontally(player.x, nextZ, player.y + stepH, bodyH - stepH, player.radius)
        && !collidesWithVehicle(player.x, nextZ, player.y + stepH, bodyH - stepH, player.radius)) {
        player.z = nextZ;
        player.y = Math.max(player.y, computeSupportFloor(player.x, player.z, player.y + stepH, player.radius));
        player.vy = 0;
      } else {
        player.pvz = 0;
      }
      if (player.grounded) {
        const groundY = terrainH(player.x, player.z);
        if (groundY > -90 && player.y < groundY && !(player.y < -1 && sewerOK(player.x,player.z,.2))) {
          player.y = groundY;
          player.vy = 0;
        }
      }
      if (wbHere && swimState.wading) {
        const drift = dt * (wbHere.isOcean ? 0.55 : 1.15);
        const driftX = wbHere.currentX * drift;
        const driftZ = wbHere.currentZ * drift;
        if (!collidesHorizontally(player.x + driftX, player.z, player.y, bodyH, player.radius)
          && !collidesWithVehicle(player.x + driftX, player.z, player.y, bodyH, player.radius)) player.x += driftX;
        if (!collidesHorizontally(player.x, player.z + driftZ, player.y, bodyH, player.radius)
          && !collidesWithVehicle(player.x, player.z + driftZ, player.y, bodyH, player.radius)) player.z += driftZ;
      }
      if (onMoon()) boundEVA();
      const previousY = player.y;
      const bedHere = wbHere ? getWaterBedAt(player.x, player.z) : null;
      const inWaterColumn = wbHere !== null && waterSurf !== null && bedHere !== null
        && (waterSurf - bedHere) > 0.22
        && player.y <= waterSurf + 0.15;
      if (eva) {
        // Limit upward speed when crossing the threshold during a station jump.
        player.vy = Math.min(player.vy, 2.35) - 1.62 * dt;
      } else {
        player.vy -= 19.5 * dt * (player.vy < 0 ? 1.28 : (keys['Space'] ? 1 : 1.9));
      }
      if (inWaterColumn && player.y < waterSurf) {
        player.vy = Math.max(player.vy, -4.5);
        player.vy *= Math.pow(0.45, dt);
      }
      player.y += player.vy * dt;
      if (!player.grounded && player.y > player.peakAirY) player.peakAirY = player.y;
      const wasGrounded = player.grounded;
      let supportY = computeSupportFloor(player.x, player.z, previousY, player.radius);
      if (onMoon()) supportY = Math.max(supportY, lunarFloor(player.x, player.z));
      if (inWaterColumn && bedHere < supportY) {
        supportY = bedHere;
      }
      // Follow continuous downhill ground even when a sprint covers more than one step.
      if (gameState.tigerForm && wasGrounded && player.vy<=0 && player.y>supportY &&
          player.y-supportY<=.18+Math.hypot(vx,vz)*dt*1.45 &&
          Math.abs(supportY-terrainH(player.x,player.z))<.12 &&
          Math.abs(previousY-terrainH(player.strideX,player.strideZ))<.35) player.y=supportY;
      if (player.y <= supportY && player.vy <= 0) {
        const fallDist = player.peakAirY - supportY;
        const impactSpeed = -player.vy;
        const tn = (!player.grounded && !inWaterColumn) ? sampleTerrainNormal(player.x, player.z, supportY) : null;
        const steepImpact = !gameState.tigerForm && !gameState.gorillaForm && tn && tn.isTerrain && (
          (tn.slope >= RAG_SLOPE_START && (player.ragdoll || (impactSpeed >= 9.5 && fallDist >= 2.6) || fallDist >= 3.6)) ||
          (tn.slope >= RAG_SLOPE_CLIFF && (impactSpeed >= 6.2 || fallDist >= 1.6))
        );
        if (steepImpact) {
          cancelPunchCharge();
          cancelBatCharge();
          _ragRoll.active = true;
          _ragRoll.age = 0;
          _ragRoll.stuckT = 0;
          _ragRoll.totalFallStartY = Math.max(player.peakAirY, player.y);
          _ragRoll.nx = tn.nx; _ragRoll.ny = tn.ny; _ragRoll.nz = tn.nz;
          const vn = (player.pvx || 0) * tn.nx + player.vy * tn.ny + (player.pvz || 0) * tn.nz;
          const bounce = (-vn > 10.5) ? 0.25 : (-vn > 5.5 ? 0.14 : 0.04);
          let rvx = (player.pvx || 0) - (1 + bounce) * Math.min(0, vn) * tn.nx;
          let rvy = player.vy - (1 + bounce) * Math.min(0, vn) * tn.ny;
          let rvz = (player.pvz || 0) - (1 + bounce) * Math.min(0, vn) * tn.nz;
          const vnAfter = rvx * tn.nx + rvy * tn.ny + rvz * tn.nz;
          if (vnAfter > 1.75) {
            _ragRoll.onSlope = false;
            player.y = supportY + 0.08;
          } else {
            _ragRoll.onSlope = true;
            player.y = supportY + 0.02;
            rvx -= vnAfter * tn.nx;
            rvy -= vnAfter * tn.ny;
            rvz -= vnAfter * tn.nz;
          }
          _ragRoll.vx = rvx; _ragRoll.vy = rvy; _ragRoll.vz = rvz;
          _ragRoll.yawDir = Math.hypot(rvx, rvz) > 0.35 ? Math.atan2(-rvx, -rvz) : Math.atan2(-tn.nx, -tn.nz);
          _ragRoll.spin = 0;
          _ragRoll.spinRate = Math.max(3.5, Math.hypot(rvx, rvz) * 1.15);
          _ragRoll.lastImpactDmgT = 0.55;
          player.pvx = rvx; player.pvz = rvz; player.vy = rvy;
          player.grounded = false;
          player.ragdoll = true;
          sfx.hit();
          spawnParticles(player.x, supportY + 0.2, player.z, 0x9ca3af, 12, 6.0);
          pushFeed('STEEP SLOPE â€” LOST FOOTING & TUMBLING!', 'border-l-amber-400');
          if (impactSpeed > 7.5 && realFall) {
            applyPlayerDamage(Math.min(26, Math.max(4, (impactSpeed - 6.0) * 2.1)), 'CLIFF IMPACT');
          }
        } else {
          if (!player.grounded) {
            if (!gameState.tigerForm && !gameState.gorillaForm && fallDist > 3.6 && !inWaterColumn && realFall && (!eva || impactSpeed > 6)) {
              const fallDmg = Math.min(65, (fallDist - 3.6) * 8.5);
              const survived = gameState.hp > fallDmg;
              applyPlayerDamage(fallDmg, 'FALL IMPACT');
              if (survived && gameState.hp > 0 && fallDist > LEG_BREAK_FALL && realFall) {
                triggerLegBreak(fallDist);
              }
            }
            player.landingDip = Math.min(0.24, Math.max(0.06, fallDist * 0.04));
            if (inWaterColumn) {
              spawnParticles(player.x, waterSurf + 0.08, player.z, 0xe0f2fe, 10, 4.5);
            }
          }
          player.y = supportY;
          player.vy = 0;
          player.grounded = true;
          player.peakAirY = supportY;
          player.ragdoll = false;
          player._airTime = 0;
        }
      } else {
        player.grounded = false;
      }
      if (!_ragRoll.active && wasGrounded && !keys['Space'] && player.vy <= 0 && player.y > supportY && player.y - supportY <= 0.35) {
        player.y = supportY;
        player.vy = 0;
        player.grounded = true;
        player.peakAirY = supportY;
      }
    }
    if (player.landingDip > 0) player.landingDip = Math.max(0, player.landingDip - dt * 1.4);
    player.coyote = player.grounded ? 0.12 : Math.max(0, (player.coyote || 0) - dt);
    if (!swimState.active) {
      const hereGroundH = terrainH(player.x, player.z);
      if (!onMoon() && player.grounded && hereGroundH > -90 && !isPlayerUnderground()) {
        if (!player.lastSafe) player.lastSafe = { x: 0, y: 0, z: 0 };
        player.lastSafe.x = player.x;
        player.lastSafe.y = player.y;
        player.lastSafe.z = player.z;
      }
      if (player.y < -60 || (hereGroundH <= -90 && player.y < -20)) {
        const safe = player.lastSafe;
        if (safe) {
          player.x = safe.x; player.y = safe.y; player.z = safe.z;
        } else {
          player.x = aura.hospitalSpawn ? aura.hospitalSpawn.x : -11.5;
          player.y = 0.18;
          player.z = aura.hospitalSpawn ? aura.hospitalSpawn.z : 18.5;
        }
        player.vy = 0; player.pvx = 0; player.pvz = 0;
        player.grounded = true; player.peakAirY = player.y;
        player.slideTimer = 0; player.airSlideReady = false;
        player.ragdoll = false;
        resetRagdollRoll();
        cancelPunchCharge();
        clearLegBreak();
        pushFeed('RECOVERED FROM THE VOID â€” RETURNED TO SAFE GROUND', 'border-l-amber-400');
      }
    }
    const lbPose = legBreak.active ? legBreakPose() : null;
    const targetEye = legBreak.active
      ? (0.42 + (1 - lbPose.k) * 1.2)
      : _ragRoll.active
      ? 0.78
      : swimState.active
      ? (swimState.submerged ? 1.12 : 1.28)
      : (player.crouching ? 1.12 : 1.62);
    player.eyeHeight += (targetEye - player.eyeHeight) * Math.min(1, dt * (legBreak.active ? 6 : 14));
    if(player.strideX!=null && player.grounded && !swimState.active && player.slideTimer<=0)
      player.walkCycle+=Math.min(.5,Math.hypot(player.x-player.strideX,player.z-player.strideZ))*1.97;
    player.strideX=null;
    const movingSpeed = !legBreak.active && (keys['KeyW'] || keys['KeyS'] || keys['KeyA'] || keys['KeyD']) && player.grounded && !swimState.active;
    const isSprintingNow = (keys['ShiftLeft'] || keys['ShiftRight']) && (keys['KeyW'] || keys['ArrowUp']) && !player.crouching && !gameState.isAiming && gameState.stamina > 0 && movingSpeed && !player.sprintExhausted;
    const bobY = movingSpeed ? Math.abs(Math.sin(player.walkCycle)) * (isSprintingNow ? 0.085 : 0.045) : 0;
    const swimBob = swimState.active ? Math.sin(swimState.strokePhase * 2) * 0.03 : 0;
    const isStepping = movingSpeed && !swimState.wading && !swimState.active && player.slideTimer <= 0 && !player.mantle.active;
    const biome = biomeAt(player.x, player.z);
    const stepSurface = under() ? 'metal'
      : (player.x >= 164 || biome === 'cove' || swimState.wading) ? 'sand'
      : (biome === 'woods' || biome === 'alpine') ? 'grass'
      : 'concrete';
    sfx.updateFootsteps(dt, isStepping, isSprintingNow, player.grounded, stepSurface);
    let swingPitch = 0;
    let punchZ = 0;
    let punchSwingX = 0;
    let punchYaw = 0;
    let punchRoll = 0;
    let recoilZ = 0;
    if (player.attackTimer > 0) {
      const t = 1 - player.attackTimer / player.attackDuration;
      const curve = Math.sin(t * Math.PI);
      if (RIGHT_WEAPONS[gameState.activeRightWeapon]?.isRanged) {
        recoilZ = curve * 0.11;
        swingPitch = curve * 0.10;
      } else if (gameState.activeRightWeapon === 'fists') {
        punchZ = curve * 0.34;
        punchSwingX = curve * 0.22;
        punchYaw = curve * 0.68;
        punchRoll = curve * 0.45;
        swingPitch = curve * 0.18;
      } else {
        swingPitch = -curve * 1.15;
      }
    }
    const leftRaise = player.leftUseTimer > 0 ? Math.sin((1 - player.leftUseTimer / 0.32) * Math.PI) * 0.22 : 0;
    if (legBreak.active) {
      fpRight.pivot.visible = true;
      fpLeft.pivot.visible = true;
      const hurt = lbPose.k;
      const rise = lbPose.riseK;
      fpRight.pivot.position.set(0.34, -0.34 + hurt * 0.06, -0.30);
      fpRight.pivot.rotation.set(0.55 * hurt, 0, -0.25 * hurt);
      fpLeft.pivot.position.set(-0.20 + rise * 0.04, -0.10 + rise * 0.06, -0.24);
      fpLeft.pivot.rotation.set(1.85 * rise + 0.4 * hurt, 0.35 * rise, 0.55 * rise);
    } else if (player.mantle.active) {
      fpRight.pivot.visible = true;
      fpLeft.pivot.visible = true;
      const mProgress = Math.min(1, player.mantle.timer / (player.mantle.duration || 0.45));
      const mArc = Math.sin(mProgress * Math.PI);
      fpRight.pivot.position.set(0.28, -0.15 + mArc * 0.12, -0.28 - mArc * 0.15);
      fpRight.pivot.rotation.set(0.85 * mArc, 0, -0.20 * mArc);
      fpLeft.pivot.position.set(-0.28, -0.15 + mArc * 0.12, -0.28 - mArc * 0.15);
      fpLeft.pivot.rotation.set(0.85 * mArc, 0, 0.20 * mArc);
    } else if (swimState.active) {
      if (swimState.surfing || swimState.jet) {
        fpRight.pivot.visible = fpLeft.pivot.visible = false;
      } else animateSwimFirstPerson();
    } else if (gameState.isAiming && RIGHT_WEAPONS[gameState.activeRightWeapon]?.isRanged) {
      fpRight.pivot.visible = false;
      fpLeft.pivot.visible = false;
    } else if (player.ragdoll) {
      fpRight.pivot.visible = true;
      fpLeft.pivot.visible = true;
      const tumble = _ragRoll.active ? _ragRoll.spin : elapsed * 7.8;
      const amp = _ragRoll.active ? 1.15 : 0.72;
      fpRight.pivot.position.set(0.28 + Math.sin(tumble) * 0.07, -0.20 + Math.cos(tumble) * 0.09, -0.28 + Math.sin(tumble * 0.7) * 0.05);
      fpRight.pivot.rotation.set(1.05 + Math.sin(tumble) * amp, Math.cos(tumble * 0.8) * 0.25, 0.35 + Math.cos(tumble) * 0.45);
      fpLeft.pivot.position.set(-0.28 + Math.cos(tumble) * 0.07, -0.20 + Math.sin(tumble) * 0.09, -0.28 - Math.cos(tumble * 0.7) * 0.05);
      fpLeft.pivot.rotation.set(1.05 + Math.cos(tumble) * amp, -Math.sin(tumble * 0.8) * 0.25, -0.35 - Math.sin(tumble) * 0.45);
    } else {
      fpRight.pivot.visible = true;
      fpLeft.pivot.visible = true;
      const isRightHook = gameState.activeRightWeapon === 'fists' && player.punchCombo === 0 && player.attackTimer > 0;
      const isLeftHook = gameState.activeRightWeapon === 'fists' && player.punchCombo === 1 && player.attackTimer > 0;

      const fpHorizSpd = Math.hypot(player.pvx || 0, player.pvz || 0);
      const fpMoveInput = Boolean(
        keys['KeyW'] || keys['KeyS'] || keys['KeyA'] || keys['KeyD'] ||
        keys['ArrowUp'] || keys['ArrowDown'] || keys['ArrowLeft'] || keys['ArrowRight']
      );
      const fpMoving = !legBreak.active && !swimState.active && player.grounded && (fpMoveInput || fpHorizSpd > 0.35);
      const fpTargetGait = fpMoving ? Math.min(1, Math.max(fpMoveInput ? 0.65 : 0, fpHorizSpd / 4.5)) : 0;
      player._fpGaitBlend = (player._fpGaitBlend || 0) + (fpTargetGait - (player._fpGaitBlend || 0)) * Math.min(1, dt * 12);
      player._fpSprintBlend = (player._fpSprintBlend || 0) + ((isSprintingNow ? 1 : 0) - (player._fpSprintBlend || 0)) * Math.min(1, dt * 10);

      const g = player._fpGaitBlend;
      const s = player._fpSprintBlend;
      const rWave = -Math.sin(player.walkCycle);
      const lWave = Math.sin(player.walkCycle);
      const bounce = Math.cos(player.walkCycle * 2);
      const sway = Math.cos(player.walkCycle);

      const rWeaponId = gameState.activeRightWeapon || 'fists';
      const rWeaponDef = RIGHT_WEAPONS[rWeaponId];
      const hasRightItem = rWeaponId !== 'fists' && Boolean(rWeaponDef);
      const isRangedRight = Boolean(rWeaponDef?.isRanged);
      const rAttackEase = (player.attackTimer > 0 || _bat.charging || _punch.charging || _punch.guardBlend > 0.2) ? 0.15 : 1.0;
      const rScale = (isRangedRight ? 0.26 : hasRightItem ? 0.48 : 0.65) * rAttackEase;

      const lSlot = gameState.leftHotbar?.[gameState.activeLeftSlot];
      const hasLeftItem = Boolean(lSlot && LEFT_ITEMS[lSlot.id]);
      const isActiveFlashlight = Boolean(hasLeftItem && lSlot.id === 'flashlight' && gameState.flashlightOn);
      const lBusyEase = (player.leftUseTimer > 0 || isLeftHook || (rWeaponId === 'fists' && (player.attackTimer > 0 || _punch.charging || _punch.guardBlend > 0.2))) ? 0.15 : 1.0;
      const lScale = (isActiveFlashlight ? 0.22 : hasLeftItem ? 0.42 : 0.65) * lBusyEase;

      const rFwd = Math.max(0, rWave);
      const rSwingX = (sway * 0.008 + rFwd * (0.014 + 0.026 * s)) * g * rScale;
      const rSwingY = (-bobY * 0.35 + (rFwd * (0.018 + 0.032 * s) - bounce * (0.007 + 0.009 * s)) * rScale) * g;
      const rSwingZ = -(rWave * (0.045 + 0.055 * s)) * g * rScale;
      const rSwingPitch = (rWave * (0.14 + 0.20 * s) + 0.06 * s) * g * rScale;
      const rSwingYaw = (rFwd * (0.08 + 0.14 * s)) * g * rScale;
      const rSwingRoll = (rWave * (0.06 + 0.10 * s)) * g * rScale;

      const rCarryY = isRangedRight ? (-0.012 * s * g) : hasRightItem ? (0.014 * g) : 0;
      const rCarryZ = isRangedRight ? (0.02 * s * g) : hasRightItem ? (-0.018 * g) : 0;
      const rCarryPitch = isRangedRight ? (-0.04 * s * g) : hasRightItem ? ((0.08 + 0.06 * s) * g) : 0;
      const rCarryRoll = isRangedRight ? (0.15 * s * g) : hasRightItem ? ((0.06 + 0.08 * s) * g) : 0;

      const lFwd = Math.max(0, lWave);
      const lSwingX = (-sway * 0.008 + lFwd * (0.014 + 0.026 * s)) * g * lScale;
      const lSwingY = (-bobY * 0.35 + (lFwd * (0.018 + 0.032 * s) - bounce * (0.007 + 0.009 * s)) * lScale) * g;
      const lSwingZ = -(lWave * (0.045 + 0.055 * s)) * g * lScale;
      const lSwingPitch = (lWave * (0.14 + 0.20 * s) + 0.06 * s) * g * lScale;
      const lSwingYaw = -(lFwd * (0.08 + 0.14 * s)) * g * lScale;
      const lSwingRoll = -(lWave * (0.06 + 0.10 * s)) * g * lScale;

      const lCarryY = isActiveFlashlight ? (0.01 * g) : hasLeftItem ? (0.014 * g) : 0;
      const lCarryZ = isActiveFlashlight ? (-0.025 * g) : hasLeftItem ? (-0.018 * g) : 0;
      const lCarryPitch = isActiveFlashlight ? (0.03 * g) : hasLeftItem ? (0.06 * g) : 0;
      const lCarryRoll = isActiveFlashlight ? 0 : hasLeftItem ? (-0.05 * g) : 0;

      let usedPunchFp = false;
      if (isBatWeapon(rWeaponDef) && _evalBatFpPose(_batFpOut, elapsed)) {
        fpRight.pivot.position.set(
          0.32 - rSwingX + _batFpOut.dx,
          -0.26 + rSwingY + rCarryY + _batFpOut.dy,
          -0.34 + rSwingZ + rCarryZ + _batFpOut.dz
        );
        fpRight.pivot.rotation.set(
          rSwingPitch + rCarryPitch + _batFpOut.rx,
          rSwingYaw + _batFpOut.ry,
          rSwingRoll + rCarryRoll + _batFpOut.rz
        );
        _bat.camRoll = _batFpOut.camRoll;
      } else if (rWeaponId === 'fists' && _evalPunchFpPose(_punchFpOut, elapsed)) {
        usedPunchFp = true;
        fpRight.pivot.position.set(
          0.32 - rSwingX + _punchFpOut.rdx,
          -0.32 + rSwingY + rCarryY + _punchFpOut.rdy,
          -0.34 + rSwingZ + rCarryZ + _punchFpOut.rdz
        );
        fpRight.pivot.rotation.set(
          rSwingPitch + rCarryPitch + _punchFpOut.rrx,
          rSwingYaw + _punchFpOut.rry,
          rSwingRoll + rCarryRoll + _punchFpOut.rrz
        );
        fpLeft.pivot.position.set(
          -0.32 + lSwingX + _punchFpOut.ldx,
          -0.32 + lSwingY + lCarryY + leftRaise + _punchFpOut.ldy,
          -0.34 + lSwingZ + lCarryZ + _punchFpOut.ldz
        );
        fpLeft.pivot.rotation.set(
          lSwingPitch + lCarryPitch + _punchFpOut.lrx,
          lSwingYaw + _punchFpOut.lry,
          lSwingRoll + lCarryRoll + _punchFpOut.lrz
        );
        _punch.camRoll = _punchFpOut.camRoll;
      } else {
        fpRight.pivot.position.set(
          0.32 - rSwingX - (isRightHook ? punchSwingX : 0),
          -0.32 + rSwingY + rCarryY + (isRightHook ? 0.05 : 0),
          -0.34 + rSwingZ + rCarryZ - (isRightHook ? punchZ : 0) + recoilZ
        );
        fpRight.pivot.rotation.set(
          swingPitch + rSwingPitch + rCarryPitch,
          rSwingYaw + (isRightHook ? punchYaw : 0),
          rSwingRoll + rCarryRoll + (isRightHook ? punchRoll : 0)
        );
      }
      if (rWeaponId === 'machete' && player.attackTimer > 0) {
        const t = 1-player.attackTimer/player.attackDuration;
        const wind = THREE.MathUtils.smoothstep(t, 0, .22);
        const slash = THREE.MathUtils.smoothstep(t, .22, .49);
        const recover = 1-THREE.MathUtils.smoothstep(t, .53, 1);
        fpRight.pivot.position.set(.32+(.19*wind-.64*slash)*recover, -.26+(.21*wind-.20*slash)*recover, -.34-(.12*wind+.32*slash)*recover);
        fpRight.pivot.rotation.set((.50*wind-.65*slash)*recover, (-.83*wind+1.67*slash)*recover, (-.85*wind+1.35*slash)*recover);
      }
      if(player.pulseCharge>0)fpRight.pivot.rotation.x+=player.pulseCharge*1.1;
      else if(player.follow && player.attackTimer>0)fpRight.pivot.rotation.z-=Math.sin(Math.PI*player.attackTimer/player.attackDuration)*1.22;
      if (!usedPunchFp) {
        fpLeft.pivot.position.set(
          -0.32 + lSwingX + (isLeftHook ? punchSwingX : 0),
          -0.32 + lSwingY + lCarryY + leftRaise + (isLeftHook ? 0.05 : 0),
          -0.34 + lSwingZ + lCarryZ - (isLeftHook ? punchZ : 0)
        );
        fpLeft.pivot.rotation.set(
          lSwingPitch + lCarryPitch + (isLeftHook ? swingPitch : 0),
          lSwingYaw + (isLeftHook ? -punchYaw : 0),
          lSwingRoll + lCarryRoll + (isLeftHook ? -punchRoll : 0)
        );
      }
      if (_doorKick.timer > 0 && !usedPunchFp && player.attackTimer <= 0 && !_bat.charging && !_punch.charging) {
        const kk = _doorKick.blend;
        fpRight.pivot.position.y -= 0.06 * kk;
        fpRight.pivot.position.z += 0.08 * kk;
        fpRight.pivot.rotation.x -= 0.22 * kk;
        fpLeft.pivot.position.y -= 0.06 * kk;
        fpLeft.pivot.position.z += 0.08 * kk;
        fpLeft.pivot.rotation.x -= 0.22 * kk;
      }
    }

    if (_doorKick.timer > 0 && !gameState.thirdPerson) {
      const kk = _doorKick.blend;
      fpKickLeg.visible = hasPlayerLanded && gameState.screen !== 'start';
      fpKickLeg.position.set(
        0.18 - 0.09 * kk,
        -0.78 + 0.54 * kk,
        -0.08 - 0.14 * kk
      );
      fpKickLeg.rotation.set(
        -0.55 + 0.73 * kk,
        0.04 + 0.02 * kk,
        -0.06 + 0.02 * kk
      );
    } else if (fpKickLeg.visible) {
      fpKickLeg.visible = false;
    }

    if (gameState.screen === 'start') {
      hasPlayerLanded = false;
    } else if (gameState.screen === 'playing' && (player.grounded || swimState.active)) {
      hasPlayerLanded = true;
    }

    if (gameState.thirdPerson || mirrorNeedsPlayerPose()) {
      if (gameState.thirdPerson) fpRoot.visible = false;
      tpRig.visible = Boolean(gameState.thirdPerson);
      tpRig.position.set(player.x, player.y + bobY - player.landingDip, player.z);

      if (typeof player.bodyYaw !== 'number') player.bodyYaw = player.yaw;
      const hasMoveKey = !legBreak.active && !player.ragdoll && !swimState.active && Boolean(
        keys['KeyW'] || keys['KeyS'] || keys['KeyA'] || keys['KeyD'] ||
        keys['ArrowUp'] || keys['ArrowDown'] || keys['ArrowLeft'] || keys['ArrowRight']
      );
      const isMoving = movingSpeed || hasMoveKey || Math.hypot(player.pvx || 0, player.pvz || 0) > 0.15 || player.attackTimer > 0 || _punch.charging || player.mantle.active || player.slideTimer > 0 || _doorKick.timer > 0;
      if (isMoving) {
        player.bodyYaw += wrapAngleDiff(player.yaw, player.bodyYaw) * Math.min(1, dt * 18);
      }
      tpRig.rotation.y = player.bodyYaw;

      tpArmR.position.copy(bindArmR);
      tpArmL.position.copy(bindArmL);
      tpHip.rotation.set(0, 0, 0);
      tpTorso.rotation.set(0, 0, 0);
      tpHead.rotation.set(0, 0, 0);
      tpArmL.rotation.set(0, 0, 0);
      tpArmR.rotation.set(0, 0, 0);
      tpElbowL.rotation.set(0, 0, 0);
      tpElbowR.rotation.set(0, 0, 0);
      tpLegL.rotation.set(0, 0, 0);
      tpLegR.rotation.set(0, 0, 0);
      tpKneeL.rotation.x = 0;
      tpKneeR.rotation.x = 0;

      const targetHeadYaw = isMoving ? THREE.MathUtils.clamp(wrapAngleDiff(player.yaw, player.bodyYaw), -0.85, 0.85) : 0;
      if (typeof player.headYaw !== 'number') player.headYaw = targetHeadYaw;
      player.headYaw += (targetHeadYaw - player.headYaw) * Math.min(1, dt * 14);
      tpHead.rotation.y = player.headYaw;

      if (legBreak.active) {
        const { k, riseK } = lbPose;
        const sev = legBreak.severity;
        tpRig.position.y = player.y + 0.06;
        tpHip.position.y = 0.26 + (1 - k) * 0.64;
        tpHip.rotation.x = -1.44 * k;
        tpHip.rotation.z = Math.sin(elapsed * 1.9) * 0.06 * k;
        tpTorso.rotation.y = Math.sin(elapsed * 2.6) * 0.10 * k;
        tpLegL.rotation.x = (0.55 + Math.sin(elapsed * 3.1) * 0.12 * sev) * k;
        tpKneeL.rotation.x = -((0.85 + Math.max(0, Math.sin(elapsed * 4.2)) * 0.3 * sev) * k);
        tpLegR.rotation.x = (0.25 - Math.sin(elapsed * 2.7) * 0.10 * sev) * k;
        tpKneeR.rotation.x = -((0.45 + Math.max(0, -Math.sin(elapsed * 3.6)) * 0.25 * sev) * k);
        tpArmL.rotation.set(0.95 * k, 0, -0.35 * k);
        tpElbowL.rotation.x = 0.45 * k;
        tpArmR.rotation.set(0.35 * k + 2.45 * riseK, 0, -0.55 * riseK);
        tpElbowR.rotation.x = 0.30 * k + 1.95 * riseK;
        tpHead.rotation.x = 0.4 * k + 0.3 * riseK;
        tpHead.rotation.z = Math.sin(elapsed * 16) * 0.30 * riseK;
        tpHip.scale.y = 1;
      } else if (player.mantle.active) {
        const mProgress = Math.min(1, player.mantle.timer / (player.mantle.duration || 0.45));
        const pullPhase = Math.sin(mProgress * Math.PI);
        const armReach = mProgress < 0.5 ? (mProgress * 2) : (1 - (mProgress - 0.5) * 2);
        tpHip.position.y = 0.90 + pullPhase * 0.15;
        tpHip.rotation.x = -0.35 * pullPhase;
        tpArmL.rotation.set(1.8 * armReach + 0.3, 0, -0.15);
        tpElbowL.rotation.x = 1.1 * armReach + 0.2;
        tpArmR.rotation.set(1.8 * armReach + 0.3, 0, 0.15);
        tpElbowR.rotation.x = 1.1 * armReach + 0.2;
        tpLegL.rotation.x = 0.9 * pullPhase;
        tpKneeL.rotation.x = -1.1 * pullPhase;
        tpLegR.rotation.x = (player.mantle.vault ? 1.2 : -.3) * pullPhase;
        tpKneeR.rotation.x = -((player.mantle.vault ? 1.55 : .4) * pullPhase);
      } else if (swimState.active) {
        if (swimState.jet) {
          tpRig.rotation.y = swimState.yaw;
          tpRig.position.y = player.y - 0.13;
          tpTorso.rotation.x = -0.24;
          tpLegL.rotation.x = tpLegR.rotation.x = -1.12;
          tpLegL.rotation.z = 0.36;
          tpLegR.rotation.z = -0.36;
          tpKneeL.rotation.x = tpKneeR.rotation.x = -1.42;
          tpHip.position.y = .9;
        } else if (swimState.surfing) {
          tpRig.position.y = player.y - 0.06;
          tpRig.rotation.y = swimState.yaw + 0.9;
          tpTorso.rotation.y = -0.58;
          tpHead.rotation.y = -0.32;
          tpArmL.rotation.z = 1.08;
          tpArmR.rotation.z = -1.08;
          tpLegL.rotation.z = 0.28;
          tpLegR.rotation.z = -0.28;
          tpLegL.rotation.x = tpLegR.rotation.x = -0.42;
          tpKneeL.rotation.x = tpKneeR.rotation.x = -0.72;
        } else animateSwimRig(dt, elapsed);
      } else if (player.slideTimer > 0) {
        tpHip.rotation.x = -0.48;
        tpLegL.rotation.x = 0.85;
        tpKneeL.rotation.x = -0.12;
        tpLegR.rotation.x = -0.65;
        tpKneeR.rotation.x = -0.95;
        tpArmL.rotation.x = -0.45;
        tpElbowL.rotation.x = 0.22;
        tpArmR.rotation.x = -0.45;
        tpElbowR.rotation.x = 0.22;
      } else if (player.ragdoll) {
        if (_ragRoll.active) {
          tpRig.rotation.y = _ragRoll.yawDir;
          const sp = _ragRoll.spin;
          tpHip.rotation.x = -sp;
          tpHip.rotation.z = Math.sin(sp * 0.63) * 0.68;
          tpTorso.rotation.set(Math.sin(sp * 1.15) * 0.28, Math.cos(sp * 0.9) * 0.34, Math.sin(sp * 0.75) * 0.22);
          tpHead.rotation.set(0.32 + Math.sin(sp * 1.4) * 0.36, 0, Math.cos(sp * 1.1) * 0.28);
          tpArmL.rotation.set(0.9 + Math.sin(sp * 1.3) * 1.25, 0, -0.75 - Math.abs(Math.cos(sp * 0.95)) * 0.85);
          tpArmR.rotation.set(0.9 + Math.sin(sp * 1.3 + 2.0) * 1.25, 0, 0.75 + Math.abs(Math.sin(sp * 0.95)) * 0.85);
          tpElbowL.rotation.x = 0.45 + Math.abs(Math.sin(sp * 1.6)) * 1.05;
          tpElbowR.rotation.x = 0.45 + Math.abs(Math.cos(sp * 1.5)) * 1.05;
          tpLegL.rotation.x = 0.25 + Math.sin(sp * 1.25) * 0.95;
          tpLegR.rotation.x = 0.25 + Math.sin(sp * 1.25 + Math.PI) * 0.95;
          tpKneeL.rotation.x = -(0.55 + Math.max(0, Math.sin(sp * 1.35)) * 0.95);
          tpKneeR.rotation.x = -(0.55 + Math.max(0, -Math.sin(sp * 1.35)) * 0.95);
        } else {
          const tumble = elapsed * 7.8;
          tpHip.rotation.x = -0.68 + Math.sin(tumble) * 0.48;
          tpHip.rotation.z = Math.cos(tumble * 0.82) * 0.36;
          tpTorso.rotation.y = Math.sin(tumble * 1.1) * 0.30;
          tpHead.rotation.x = 0.35 + Math.sin(tumble * 1.3) * 0.28;
          tpArmL.rotation.set(1.55 + Math.sin(tumble) * 0.95, 0, -0.95 - Math.cos(tumble) * 0.45);
          tpArmR.rotation.set(1.55 + Math.sin(tumble + 2.1) * 0.95, 0, 0.95 + Math.cos(tumble + 2.1) * 0.45);
          tpElbowL.rotation.x = 0.65 + Math.abs(Math.sin(tumble)) * 0.65;
          tpElbowR.rotation.x = 0.65 + Math.abs(Math.cos(tumble)) * 0.65;
          tpLegL.rotation.x = Math.sin(tumble * 1.25) * 0.92;
          tpLegR.rotation.x = Math.sin(tumble * 1.25 + Math.PI) * 0.92;
          tpKneeL.rotation.x = -(0.55 + Math.max(0, Math.sin(tumble)) * 0.82);
          tpKneeR.rotation.x = -(0.55 + Math.max(0, -Math.sin(tumble)) * 0.82);
        }
      } else if (!player.grounded) {
        const airBlend = Math.max(-1, Math.min(1, player.vy / 6.5));
        if (airBlend > 0.1) {
          tpHip.rotation.x = -0.14 * airBlend;
          tpLegL.rotation.x = -0.82 * airBlend;
          tpKneeL.rotation.x = -0.95 * airBlend;
          tpLegR.rotation.x = 0.42 * airBlend;
          tpKneeR.rotation.x = -0.25 * airBlend;
          tpArmL.rotation.x = 0.95 * airBlend;
          tpArmL.rotation.z = -0.22 * airBlend;
          tpElbowL.rotation.x = 0.45 * airBlend;
          tpArmR.rotation.x = -0.52 * airBlend;
          tpArmR.rotation.z = 0.22 * airBlend;
          tpElbowR.rotation.x = 0.45 * airBlend;
        } else {
          tpHip.rotation.x = -0.08;
          tpLegL.rotation.x = -0.34;
          tpKneeL.rotation.x = -0.42;
          tpLegR.rotation.x = -0.18;
          tpKneeR.rotation.x = -0.30;
          tpArmL.rotation.x = 0.48;
          tpArmL.rotation.z = -0.38;
          tpElbowL.rotation.x = 0.35;
          tpArmR.rotation.x = 0.48;
          tpArmR.rotation.z = 0.38;
          tpElbowR.rotation.x = 0.35;
        }
      } else {
        const groundSpd = Math.hypot(player.pvx || 0, player.pvz || 0);
        const activeMove = movingSpeed || groundSpd > 0.35;
        const targetGait = activeMove ? Math.min(1, Math.max(movingSpeed ? 0.65 : 0, groundSpd / 4.5)) : 0;
        player._gaitBlend = (player._gaitBlend || 0) + (targetGait - (player._gaitBlend || 0)) * Math.min(1, dt * 12);
        player._sprintBlend = (player._sprintBlend || 0) + ((isSprintingNow ? 1 : 0) - (player._sprintBlend || 0)) * Math.min(1, dt * 10);

        const gb = player._gaitBlend;
        const sb = player._sprintBlend;
        const bodyFwdX = -Math.sin(player.bodyYaw);
        const bodyFwdZ = -Math.cos(player.bodyYaw);
        const fwdDot = (player.pvx || 0) * bodyFwdX + (player.pvz || 0) * bodyFwdZ;
        const dirSign = fwdDot < -0.25 ? -1 : 1;

        const phase = player.walkCycle;
        const stride = Math.sin(phase) * dirSign;
        const oppStride = -stride;
        const fwdL = Math.max(0, stride);
        const backL = Math.max(0, -stride);
        const fwdR = Math.max(0, oppStride);
        const backR = Math.max(0, -oppStride);
        const armFwdL = Math.max(0, -stride);
        const armBackL = Math.max(0, stride);
        const armFwdR = Math.max(0, stride);
        const armBackR = Math.max(0, -stride);
        const wade = swimState.wading && activeMove;

        tpHip.rotation.x = -(0.04 + 0.18 * sb) * gb - (wade ? 0.10 : 0);
        tpHip.rotation.z = stride * (0.045 + 0.03 * sb) * gb;

        tpTorso.rotation.x = (0.04 + 0.12 * sb) * gb;
        tpTorso.rotation.y = -stride * (0.11 + 0.13 * sb) * gb;
        tpTorso.rotation.z = -stride * (0.035 + 0.035 * sb) * gb;

        tpHead.rotation.y += stride * (0.06 + 0.08 * sb) * gb;
        tpHead.rotation.x += (0.02 + 0.12 * sb) * gb;

        const legAmp = (0.62 + 0.50 * sb) * gb * (wade ? 1.2 : 1);
        tpLegL.rotation.x = stride * legAmp;
        tpLegR.rotation.x = oppStride * legAmp;
        tpKneeL.rotation.x = -((0.08 + fwdL * (0.28 + 0.32 * sb) + backL * (0.48 + 0.65 * sb)) * gb + (wade ? 0.28 : 0));
        tpKneeR.rotation.x = -((0.08 + fwdR * (0.28 + 0.32 * sb) + backR * (0.48 + 0.65 * sb)) * gb + (wade ? 0.28 : 0));

        tpArmL.rotation.x = (armFwdL * (0.72 + 0.56 * sb) - armBackL * (0.54 + 0.44 * sb) + 0.12 * sb) * gb + leftRaise * 3.5;
        tpArmL.rotation.y = -armFwdL * (0.10 + 0.12 * sb) * gb;
        tpArmL.rotation.z = (-0.07 - 0.03 * sb + (armFwdL * (0.14 + 0.12 * sb) - armBackL * 0.05) * gb) + (wade ? -0.20 : 0);
        tpElbowL.rotation.x = 0.12 * (1 - gb) + (0.16 + 0.89 * sb + armFwdL * (0.42 + 0.35 * sb)) * gb;

        tpArmR.rotation.x = (armFwdR * (0.72 + 0.56 * sb) - armBackR * (0.54 + 0.44 * sb) + 0.12 * sb) * gb;
        tpArmR.rotation.y = armFwdR * (0.10 + 0.12 * sb) * gb;
        tpArmR.rotation.z = (0.07 + 0.03 * sb - (armFwdR * (0.14 + 0.12 * sb) - armBackR * 0.05) * gb) + (wade ? 0.20 : 0);
        tpElbowR.rotation.x = 0.12 * (1 - gb) + (0.16 + 0.89 * sb + armFwdR * (0.42 + 0.35 * sb)) * gb;
      }
      if (!swimState.active && !legBreak.active && !player.mantle.active) {
        const curW = RIGHT_WEAPONS[gameState.activeRightWeapon];
        if (curW?.isRanged) {
          tpArmR.rotation.set(1.48+swingPitch+(player.pulseCharge||0),0,0);
          tpElbowR.rotation.x = 0.18;
        } else if (isBatWeapon(curW) && (_bat.charging || (_bat.swingActive && player.attackTimer > 0))) {
          if (_bat.charging) {
            const c = _bat.windup;
            tpTorso.rotation.y = -0.60 * c;
            tpTorso.rotation.x = -0.06 * c;
            tpArmR.rotation.set(0.30 + 1.25 * c, -0.22 * c, 0.14 + 0.72 * c);
            tpElbowR.rotation.x = 0.22 + 0.98 * c;
            tpArmL.rotation.set(0.85 * c, 0, 0.42 * c);
            tpElbowL.rotation.x = 0.80 * c;
            tpHead.rotation.y += 0.48 * c;
          } else {
            const t = Math.max(0, Math.min(1, 1 - player.attackTimer / Math.max(0.001, player.attackDuration)));
            const p = _bat.swingPower;
            const sw = _bat.swingStartWindup > 0.12 ? _bat.swingStartWindup : 0.58;
            const ft = Math.min(1.12, 0.85 + 0.25 * p);
            const wTY = -0.60 * sw, wARx = 0.30 + 1.25 * sw, wARy = -0.22 * sw, wARz = 0.14 + 0.72 * sw, wERx = 0.22 + 0.98 * sw, wALx = 0.85 * sw, wALz = 0.42 * sw, wELx = 0.80 * sw, wHY = 0.48 * sw;
            const mTY = 0.12, mARx = 1.48, mARy = 0.05, mARz = -0.10, mERx = 0.18, mALx = 0.55, mALz = -0.28, mELx = 0.70, mHY = -0.08;
            const fTY = 0.64 * ft, fARx = 1.22, fARy = 0.28, fARz = -0.85 * ft, fERx = 0.52, fALx = 0.28, fALz = -0.52, fELx = 0.58, fHY = -0.45 * ft;
            const mix = (a, b, u) => a + (b - a) * u;
            const snapEnd = _bat.swingStartWindup > 0.12 ? 0.15 : 0.33;
            const windEnd = _bat.swingStartWindup > 0.12 ? 0 : 0.18;
            const slashEnd = _bat.swingStartWindup > 0.12 ? 0.30 : 0.47;
            const holdEnd = _bat.swingStartWindup > 0.12 ? 0.44 : 0.56;
            if (t < windEnd) {
              const u = _batEaseOut(t / windEnd);
              tpTorso.rotation.y = mix(tpTorso.rotation.y, wTY, u);
              tpArmR.rotation.set(mix(tpArmR.rotation.x, wARx, u), mix(tpArmR.rotation.y, wARy, u), mix(tpArmR.rotation.z, wARz, u));
              tpElbowR.rotation.x = mix(tpElbowR.rotation.x, wERx, u);
              tpArmL.rotation.set(mix(tpArmL.rotation.x, wALx, u), 0, mix(tpArmL.rotation.z, wALz, u));
              tpElbowL.rotation.x = mix(tpElbowL.rotation.x, wELx, u);
              tpHead.rotation.y += wHY * u;
            } else if (t < snapEnd) {
              const u = _batEaseInQuad((t - windEnd) / Math.max(0.01, snapEnd - windEnd));
              tpTorso.rotation.y = mix(wTY, mTY, u);
              tpArmR.rotation.set(mix(wARx, mARx, u), mix(wARy, mARy, u), mix(wARz, mARz, u));
              tpElbowR.rotation.x = mix(wERx, mERx, u);
              tpArmL.rotation.set(mix(wALx, mALx, u), 0, mix(wALz, mALz, u));
              tpElbowL.rotation.x = mix(wELx, mELx, u);
              tpHead.rotation.y += mix(wHY, mHY, u);
            } else if (t < slashEnd) {
              const u = _batEaseOut((t - snapEnd) / Math.max(0.01, slashEnd - snapEnd));
              tpTorso.rotation.y = mix(mTY, fTY, u);
              tpArmR.rotation.set(mix(mARx, fARx, u), mix(mARy, fARy, u), mix(mARz, fARz, u));
              tpElbowR.rotation.x = mix(mERx, fERx, u);
              tpArmL.rotation.set(mix(mALx, fALx, u), 0, mix(mALz, fALz, u));
              tpElbowL.rotation.x = mix(mELx, fELx, u);
              tpHead.rotation.y += mix(mHY, fHY, u);
            } else if (t < holdEnd) {
              tpTorso.rotation.y = fTY;
              tpArmR.rotation.set(fARx, fARy, fARz);
              tpElbowR.rotation.x = fERx;
              tpArmL.rotation.set(fALx, 0, fALz);
              tpElbowL.rotation.x = fELx;
              tpHead.rotation.y += fHY;
            } else {
              const u = 1 - _batSmooth((t - holdEnd) / Math.max(0.01, 1 - holdEnd));
              tpTorso.rotation.y = mix(tpTorso.rotation.y, fTY, u);
              tpArmR.rotation.set(mix(tpArmR.rotation.x, fARx, u), mix(tpArmR.rotation.y, fARy, u), mix(tpArmR.rotation.z, fARz, u));
              tpElbowR.rotation.x = mix(tpElbowR.rotation.x, fERx, u);
              tpArmL.rotation.set(mix(tpArmL.rotation.x, fALx, u), 0, mix(tpArmL.rotation.z, fALz, u));
              tpElbowL.rotation.x = mix(tpElbowL.rotation.x, fELx, u);
              tpHead.rotation.y += fHY * u;
            }
          }
        } else if (!player.ragdoll && (!curW || curW.id === 'fists') && (_punch.charging || (_punch.swingActive && player.attackTimer > 0) || _punch.guardBlend > 0.02)) {
          const po = _evalPunchTpPose(elapsed);
          const blend = (_punch.charging || (_punch.swingActive && player.attackTimer > 0)) ? 1 : _punch.guardBlend;
          tpTorso.rotation.y = _punchMix(tpTorso.rotation.y, po.ty, blend);
          tpTorso.rotation.x = _punchMix(tpTorso.rotation.x, po.tx, blend);
          tpHead.rotation.y += po.hy * blend;
          _punch.hipDrop = po.hipDrop * blend;
          tpArmR.rotation.set(
            _punchMix(tpArmR.rotation.x, po.arx, blend),
            _punchMix(tpArmR.rotation.y, po.ary, blend),
            _punchMix(tpArmR.rotation.z, po.arz, blend)
          );
          tpElbowR.rotation.x = _punchMix(tpElbowR.rotation.x, po.erx, blend);
          tpArmL.rotation.set(
            _punchMix(tpArmL.rotation.x, po.alx, blend),
            _punchMix(tpArmL.rotation.y, po.aly, blend),
            _punchMix(tpArmL.rotation.z, po.alz, blend)
          );
          tpElbowL.rotation.x = _punchMix(tpElbowL.rotation.x, po.elx, blend);
          if (!movingSpeed && player.grounded && (_punch.charging || _punch.swingActive)) {
            const st = Math.min(1, _punch.charging ? _punch.windup : 0.75);
            tpLegL.rotation.x += 0.20 * st;
            tpLegR.rotation.x += -0.16 * st;
            tpKneeL.rotation.x -= 0.28 * st;
            tpKneeR.rotation.x -= 0.24 * st;
          }
        } else if (curW?.id === 'machete' && _bat.charging) {
          const c = _bat.windup;
          tpTorso.rotation.y = -.55 * c;
          tpArmR.rotation.set(1.25 * c, -.72 * c, .82 * c);
          tpElbowR.rotation.x = .72 * c;
        } else if (curW?.id === 'machete' && _bat.swingActive && player.attackTimer > 0) {
          const t = 1-player.attackTimer/player.attackDuration;
          const wind = THREE.MathUtils.smoothstep(t, 0, .18);
          const slash = THREE.MathUtils.smoothstep(t, .18, .44);
          const recover = 1-THREE.MathUtils.smoothstep(t, .50, 1);
          tpTorso.rotation.y = (-.55 * (1-wind) + .92*slash)*recover;
          tpArmR.rotation.set((1.3*(1-wind)-.46*slash)*recover,(-.72*(1-wind)+1.25*slash)*recover,(.82*(1-wind)-1.30*slash)*recover);
          tpElbowR.rotation.x = (.82*(1-wind)-.72*slash)*recover;
        } else if (curW?.id === 'machete' && player.attackTimer > 0) {
          const t = 1-player.attackTimer/player.attackDuration;
          const wind = THREE.MathUtils.smoothstep(t, 0, .22);
          const slash = THREE.MathUtils.smoothstep(t, .22, .49);
          const recover = 1-THREE.MathUtils.smoothstep(t, .53, 1);
          tpTorso.rotation.y = (-.45*wind+.92*slash)*recover;
          tpArmR.rotation.set((1.55*wind-.46*slash)*recover,(-.7*wind+1.25*slash)*recover,(.75*wind-1.30*slash)*recover);
          tpElbowR.rotation.x = (.95*wind-.72*slash)*recover;
        } else if (player.attackTimer > 0) {
          tpArmR.rotation.x = -swingPitch * 1.4;
          tpElbowR.rotation.x = 0.35;
        }
      }
      if (_doorKick.timer > 0 && !swimState.active && !legBreak.active && !player.mantle.active && !player.ragdoll) {
        const kk = _doorKick.blend;
        const ku = 1 - _doorKick.timer / DOOR_KICK_DUR;
        tpHip.rotation.x = _punchMix(tpHip.rotation.x, -0.16, kk);
        tpTorso.rotation.x = _punchMix(tpTorso.rotation.x, -0.22, kk);
        tpLegR.rotation.x = _punchMix(tpLegR.rotation.x, 1.48, kk);
        tpKneeR.rotation.x = _punchMix(tpKneeR.rotation.x, ku < 0.18 ? -1.15 : -0.08, Math.min(1, kk * 1.4));
        tpLegL.rotation.x = _punchMix(tpLegL.rotation.x, -0.22, kk);
        tpKneeL.rotation.x = _punchMix(tpKneeL.rotation.x, -0.18, kk);
        if (player.attackTimer <= 0 && !_bat.charging && !_punch.charging) {
          tpArmR.rotation.x = _punchMix(tpArmR.rotation.x, -0.55, kk);
          tpArmL.rotation.x = _punchMix(tpArmL.rotation.x, 0.45, kk);
        }
      }
      if (!legBreak.active && !player.mantle.active) {
        const targetCrouch = player.crouching ? 1 : 0;
        player.crouchBlend = (player.crouchBlend || 0)
          + (targetCrouch - (player.crouchBlend || 0)) * Math.min(1, dt * 12);
        const cb = player.crouchBlend;
        tpHip.scale.y = 1;
        if (_ragRoll.active) {
          tpHip.position.y = 0.44;
        } else {
          tpHip.position.y = 0.90 - _punch.hipDrop;
          tpHip.rotation.x += -0.28 * cb;
          tpTorso.rotation.x += 0.16 * cb;
          tpHead.rotation.x += -0.08 * cb;
          tpLegL.rotation.x = THREE.MathUtils.lerp(tpLegL.rotation.x, 1.18 + tpLegL.rotation.x * 0.25, cb);
          tpLegR.rotation.x = THREE.MathUtils.lerp(tpLegR.rotation.x, 1.18 + tpLegR.rotation.x * 0.25, cb);
          tpKneeL.rotation.x = THREE.MathUtils.lerp(tpKneeL.rotation.x, -1.75, cb);
          tpKneeR.rotation.x = THREE.MathUtils.lerp(tpKneeR.rotation.x, -1.75, cb);
          if (cb > 0) {
            const legHeight = (leg, knee) => {
              const thigh = tpHip.rotation.x + leg.rotation.x;
              const shin = thigh + knee.rotation.x;
              return 0.38 * Math.cos(thigh) + 0.36 * Math.cos(shin);
            };
            const extension = Math.max(legHeight(tpLegL, tpKneeL), legHeight(tpLegR, tpKneeR));
            tpHip.position.y -= Math.max(0, 0.74 - extension) * cb;
          }
        }

        if (!movingSpeed && player.grounded && !player.crouching && !swimState.active
          && player.attackTimer <= 0 && !_bat.charging && !_punch.charging && _punch.guardBlend <= 0.05 && player.slideTimer <= 0 && !player.ragdoll
          && !(gameState.isAiming && RIGHT_WEAPONS[gameState.activeRightWeapon]?.isRanged)) {
          const ip = idlePoseTargets(elapsed);
          tpArmL.rotation.x += ip.armLx;
          tpArmL.rotation.z += ip.armLz;
          tpArmR.rotation.x += ip.armRx;
          tpArmR.rotation.z += ip.armRz;
          tpElbowL.rotation.x += ip.elbowL;
          tpElbowR.rotation.x += ip.elbowR;
          tpTorso.rotation.y += ip.torsoY;
          tpTorso.rotation.x += ip.torsoX;
          tpHead.rotation.x += ip.headX;
          tpHead.rotation.y += ip.headY;
          tpHip.position.y += ip.hipY;
        }
      }

      if (isCarryingPawnItem() && !player.ragdoll) {
        tpArmL.rotation.set(.95, 0, -.22);
        tpArmR.rotation.set(.95, 0, .22);
        tpElbowL.rotation.x = tpElbowR.rotation.x = .75;
      }
      if (!gameState.thirdPerson) tpHead.rotation.x += player.pitch;
    }

    if (gameState.thirdPerson) {
      if (swimState.jet && ski.model) poseJetHands(ski.model, playerRig);
      resetFpWallTuck();
      const isFrontCam = (gameState.thirdPerson === 2 || gameState.thirdPersonFront === true);
      const camSign = isFrontCam ? -1 : 1;
      const basePivotY = legBreak.active
        ? player.y + 0.55 + (1 - lbPose.k) * 0.9
        : swimState.jet ? player.y + 1.75 : swimState.active ? player.y + 0.90 : player.y + (player.crouching ? 1.15 : 1.56);
      const chestY = player.y + Math.min(0.95, basePivotY - player.y);
      const camPad = getCameraNearPad();
      const safePivot = resolveCameraPosition(player.x, chestY, player.z, player.x, basePivotY, player.z, camPad);
      const pivotY = safePivot.y;
      const camDist = 3.25;
      const sinYaw = Math.sin(player.yaw);
      const cosYaw = Math.cos(player.yaw);
      const sinPitch = Math.sin(player.pitch);
      const cosPitch = Math.cos(player.pitch);
      const shakeX = meteorDrop.cameraShake > 0 ? (Math.random() - 0.5) * meteorDrop.cameraShake * 0.45 : 0;
      const shakeY = meteorDrop.cameraShake > 0 ? (Math.random() - 0.5) * meteorDrop.cameraShake * 0.45 : 0;
      const idealX = player.x + camSign * sinYaw * cosPitch * camDist + shakeX;
      const idealY = pivotY - camSign * sinPitch * camDist - 0.15 + shakeY;
      const idealZ = player.z + camSign * cosYaw * cosPitch * camDist;
      const safeTp = resolveCameraPosition(player.x, pivotY, player.z, idealX, idealY, idealZ, camPad);
      _camLastAnchor.x = player.x; _camLastAnchor.y = pivotY; _camLastAnchor.z = player.z; _camLastAnchor.valid = true;
      const tpDist = Math.hypot(safeTp.x - player.x, safeTp.y - pivotY, safeTp.z - player.z);
      tpRig.visible = tpDist > 0.9;
      camera.position.set(safeTp.x, safeTp.y, safeTp.z);
      camera.rotation.z = legBreak.active ? Math.sin(elapsed * 2.3) * 0.035 * lbPose.k : 0;
      if (isFrontCam) {
        camera.lookAt(player.x + sinYaw * 4, pivotY - sinPitch * 4, player.z + cosYaw * 4);
      } else {
        camera.lookAt(player.x - sinYaw * 4, pivotY + sinPitch * 4, player.z - cosYaw * 4);
      }
    } else {
      const wasVisible = fpRoot.visible;
      fpRoot.visible = hasPlayerLanded && gameState.screen !== 'start';
      tpRig.visible = false;
      if (!fpRoot.visible) {
        resetFpWallTuck();
        if (wasVisible) refreshFlashlightBeam();
      } else if (!wasVisible) {
        armDrag.yaw = null;
        refreshFlashlightBeam();
      }
      const shakeX = meteorDrop.cameraShake > 0 ? (Math.random() - 0.5) * meteorDrop.cameraShake * 0.45 : 0;
      const shakeY = meteorDrop.cameraShake > 0 ? (Math.random() - 0.5) * meteorDrop.cameraShake * 0.45 : 0;
      const fpAnchorY = Math.min(player.y + player.eyeHeight, player.y + 1.0);
      const targetEyeY = player.y + (gameState.tigerForm && !swimState.active ? 1.03 : gameState.gorillaForm && !swimState.active ? 1.91 : player.eyeHeight) + bobY + swimBob - player.landingDip + shakeY;
      const safeFp = resolveCameraPosition(
        player.x, fpAnchorY, player.z,
        player.x + shakeX, targetEyeY, player.z,
        getCameraNearPad()
      );
      _camLastAnchor.x = player.x; _camLastAnchor.y = fpAnchorY; _camLastAnchor.z = player.z; _camLastAnchor.valid = true;
      player.bodyYaw = player.yaw;
      player.headYaw = 0;
      camera.position.set(safeFp.x, safeFp.y, safeFp.z);
      camera.rotation.y = player.yaw;
      camera.rotation.x = player.pitch + (_ragRoll.active ? _ragRoll.camPitch : _punch.camPitch + _doorKick.camPitch);
      camera.rotation.z = swimState.active
        ? Math.sin(swimState.strokePhase) * 0.045 + (swimState.submerged ? Math.sin(elapsed * 1.3) * 0.015 : 0)
        : legBreak.active
        ? Math.sin(elapsed * 2.2) * 0.03 + lbPose.k * 0.14
        : _ragRoll.active
        ? _ragRoll.camRoll
        : (_bat.camRoll + _punch.camRoll + _doorKick.camRoll);
      updateFirstPersonWallTuck(dt);
    }
  }
  animateDetonator(dt);
  applyGroundShake(camera,dt,elapsed);
  const reaching = pp.npc?.mesh?.visible && !pp.npc.picked && keys.KeyG &&
    !swimState.active && !player.attackTimer && canPickpocket();
  const reach = reaching ? 1 - _punchSmooth((pp.prog - .72) / .28) : 0;
  const wasReaching = pp.reach > .01;
  pp.reach = THREE.MathUtils.lerp(pp.reach, reach, 1 - Math.exp(-dt * 14));
  if (gameState.inCar || swimState.jet) pp.reach = 0;
  if (wasReaching !== (pp.reach > .01) && !gameState.inCar && !swimState.jet) {
    const showItem = pp.reach <= .01 && !isCarryingPawnItem();
    fpRight.itemMount.visible = showItem;
    if (heldThird) heldThird.visible = showItem;
  }
  if (pp.reach > .01) {
    const k = pp.reach;
    const lift = Math.sin(Math.PI * pp.prog);
    fpRight.pivot.position.lerp(reachPosition.set(.22, -.38 + .08 * lift, -.46), k);
    fpRight.pivot.rotation.x = _punchMix(fpRight.pivot.rotation.x, -.22 + .28 * lift, k);
    fpRight.pivot.rotation.y = _punchMix(fpRight.pivot.rotation.y, .3, k);
    fpRight.pivot.rotation.z = _punchMix(fpRight.pivot.rotation.z, -.65, k);
    if (pp.npc && gameState.thirdPerson) {
      const yaw = Math.atan2(player.x - pp.npc.x, player.z - pp.npc.z);
      tpRig.rotation.y += wrapAngleDiff(yaw, tpRig.rotation.y) * k;
    }
    tpTorso.rotation.x = _punchMix(tpTorso.rotation.x, .24, k);
    tpArmR.rotation.set(_punchMix(tpArmR.rotation.x, 1.05, k), -.22 * k, -.16 * k);
    tpElbowR.rotation.x = _punchMix(tpElbowR.rotation.x, .45 + .35 * lift, k);
  }
  const treatmentTime = stepTreatment(dt, gameState.inCar || swimState.jet || gameState.screen !== 'playing');
  if (treatmentTime !== null) {
    poseTreatment(treatmentTime, fpRoot, fpLeft, fpRight, gameState.thirdPerson ? playerRig : null, heldThird, heldLeftThird);
  }
  enforceCameraClearance();
  if (gameState.gorillaForm) renderGorilla(dt, tpRig, fpRoot, _punch, [fpLeft,fpRight], swimState.active);
  if (gameState.tigerForm) renderTiger(dt, tpRig, fpRoot, swimState, [fpLeft,fpRight], _punch.windup);
  if (swimState.jet && ski.model && !gameState.thirdPerson) {
    fpRoot.position.set(0, 0, 0);
    fpRoot.rotation.set(0, 0, 0);
    fpLeft.itemMount.visible = fpRight.itemMount.visible = false;
    poseJetHands(ski.model, null, camera, fpLeft, fpRight);
    vehicleHandsActive = true;
  }
  refreshFlashlightBeam();
  updateMeleeContact(dt);
  for (let i = worldPickups.length - 1; i >= 0; i--) {
    const p = worldPickups[i];
    p.phase += dt * 2.8;
    p.group.rotation.y += dt * 1.8;
    p.group.position.y = p.baseY + Math.sin(p.phase) * 0.12;
    const pdx = player.x - p.x, pdz = player.z - p.z;
    if (pdx * pdx + pdz * pdz < 1.8225 && Math.abs(player.y - p.y) < 1.8) {
      if (hooks.mpIsGuest()) {
        if (!p.asked) { p.asked = true; hooks.mpWorldEvent({ t: 'pickup_take', netId: p.netId }); }
        continue;
      }
      if (collectPickup(p)) {
        hooks.mpWorldEvent({ t: 'pickup_taken', netId: p.netId });
        worldRoot.remove(p.group);
        freeGeo(p.group);
        worldPickups.splice(i, 1);
      }
    }
  }
  stepParticles(dt);
  for (let i = 0; i < aviationBeacons.length; i++) {
    const pulse = Math.sin(elapsed * 4.5 + i * 1.4) > 0.25;
    aviationBeacons[i].visible = pulse;
  }
  updateProjectileWieners(dt);
  updateBuildingLods();
  updateSkyscraperInteriors();
  updateNPCs(dt, elapsed);
  updateZoneAndPrompts();
  hooks.updateHUD();
}

export function enhancePerFrame(dt, elapsed, flying = false) {
  if (gameState.screen === 'start') {
    hasPlayerLanded = false;
    if (fpRoot.visible) {
      fpRoot.visible = false;
      resetFpWallTuck();
      refreshFlashlightBeam();
    }
  }
  for (let i = 0; i < npcs.length; i++) {
    const n = npcs[i];
    if (!n.spawned || !n.mesh || !n.mesh.visible || !n.mesh.userData?.face) continue;
    const dx = n.x - camera.position.x, dz = n.z - camera.position.z;
    if (dx * dx + dz * dz > 32 * 32) continue;
    const bl = n.asleep || ((elapsed * 0.8 + n.id * 1.37) % 3.6) < 0.13;
    setFaceMood(n.mesh.userData.face, n.asleep ? 'neutral' : n.hostile ? 'angry' : n.fleeTimer > 0 ? 'scared' : (n.age === 'child' ? 'happy' : 'neutral'), bl);
  }
  const nowMs = performance.now();
  enhancePerFrame._auxAcc = (enhancePerFrame._auxAcc || 0) + dt;
  if (nowMs - (enhancePerFrame._auxT || 0) >= 100) {
    enhancePerFrame._auxT = nowMs;
    updatePickpocket(enhancePerFrame._auxAcc, flying || swimState.jet || swimState.surfing);
    enhancePerFrame._auxAcc = 0;
    refreshFlashlightBeam();
  }
  swimState.pitch = player.pitch;
  updateBiomeAtmosphere(dt, elapsed);
  if (typeof hooks.updateWater === 'function') hooks.updateWater(dt, elapsed);
  if (swimState.active) {
    updateSwimFeedback(dt);
  } else {
    swimO2Warned = false;
    swimDrownT = 0;
  }
  auraFrame(dt, elapsed);
  if (fpRoot.visible) {
    fpLeft.updateShoulder();
    fpRight.updateShoulder();
  }
  if (!pp.hinted && elapsed > 6) { pp.hinted = true; pushFeed('TIP: SNEAK BEHIND A CITIZEN & HOLD [G] TO PICKPOCKET', 'border-l-emerald-400'); }
}

export function nearestManhole(r) {
  const r2 = r * r;
  for (let i = 0; i < manholes.length; i++) {
    const dx = player.x - manholes[i][0], dz = player.z - manholes[i][1];
    if (dx * dx + dz * dz < r2) return i;
  }
  return -1;
}

export function startClimb(dir, i) {
  climb.on = true; climb.dir = dir; if (dir < 0) reviveRats(); climb.t = 0; climb.i = i; sfx.mantle();
  clearLegBreak();
  pushFeed(dir < 0 ? 'CLIMBING DOWN INTO THE SEWERS' : 'CLIMBING OUT', dir < 0 ? 'border-l-emerald-400' : 'border-l-sky-400');
}

export function climbFrame(dt) {
  if (!climb.on) return;
  climb.t = Math.min(1, climb.t + dt / 2.2);
  const e = climb.t * climb.t * (3 - 2 * climb.t), top = manholeCovers[climb.i].position.y - .04, bot = SFY + 0.02, m = manholes[climb.i];
  player.x = m[0]; player.z = m[1]; player.vy = 0; player.grounded = true;
  player.y = climb.dir < 0 ? top + (bot - top) * e : bot + (top - bot) * e; player.peakAirY = player.y;
  if (climb.t >= 1) { climb.on = false; manholeCovers[climb.i].visible = true; }
}


const UNDER_BG = new THREE.Color(0x070a09);


const DEBUG_VOID = typeof location !== 'undefined' && /[?&]debugVoid\b/.test(location.search);
let _dbgVoidEl = null;
function initDebugVoid() {
  if (!DEBUG_VOID || _dbgVoidEl || typeof document === 'undefined') return;
  const el = document.createElement('div');
  el.id = 'debug-void';
  el.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:9999;padding:6px 8px;font:12px monospace;color:#0f0;background:rgba(0,0,0,0.7);white-space:pre;pointer-events:none;border:1px solid #0f0';
  (document.body || document.documentElement).appendChild(el);
  _dbgVoidEl = el;
}

const COMPASS_DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
function setTextCached(el, text) {
  if (el._txt === text) return;
  el._txt = text;
  el.textContent = text;
}

export function auraFrame(dt, t) {
  climbFrame(dt); ratFrame(dt, t); if (aura.ahCull) aura.ahCull(dt);
  const u = isPlayerUnderground();

  if (u) {
    if (scene.background !== UNDER_BG) scene.background = UNDER_BG;
    if (skyGroup.visible) skyGroup.visible = false;
  } else {
    if (scene.background === UNDER_BG) scene.background = AT.bg;
    if (!skyGroup.visible) skyGroup.visible = true;
  }

  if (u !== AT.on) {
    AT.on = u;
    for (let i = 0; i < sewerLights.length; i++) {
      const l = sewerLights[i];
      if (l.userData.baseIntensity === undefined) l.userData.baseIntensity = l.intensity;
      l.visible = false;
      l.intensity = 0;
    }
    initSewerLightSlots();
    if (uLight.userData.baseIntensity === undefined) uLight.userData.baseIntensity = uLight.intensity;
    uLight.visible = true;
    uLight.intensity = u ? uLight.userData.baseIntensity : 0;
    if (!u) {
      const hiExit = gameState.settings.graphics === 'high';
      sunLight.intensity = Math.max(0.25, hiExit ? 1.65 : 1.45);
      hemiLight.intensity = Math.max(0.2, hiExit ? 0.62 : 0.55);
    }
  }
  if (u) {
    if (scene.fog) { scene.fog.color.set(0x0a100d); if ('density' in scene.fog) scene.fog.density = 0.016; }
    sunLight.intensity = 0; hemiLight.intensity = 0.22; uLight.position.set(player.x, player.y + 2.2, player.z);
  }
  updateSewerLights(dt, t, u);
  copFrame(dt, t); suspFrame(dt, t);
  // Sample the final steering and hinge transforms after suspension updates.
  const car = gameState.inCar && vehicles[gameState.activeCarIndex];
  if (!gameState.thirdPerson && hasCarHands(car)) {
    fpRoot.visible = true;
    fpRoot.position.set(0, 0, 0);
    fpRoot.rotation.set(0, 0, 0);
    fpLeft.itemMount.visible = fpRight.itemMount.visible = false;
    poseCarHands(car, camera, fpLeft, fpRight);
    vehicleHandsActive = true;
  }
  {
    let wantDeep = u || climb.on;
    if (!wantDeep && !gameState.inCar) {
      for (let i = 0; i < manholes.length; i++) {
        if (!manholeOpen[i]) continue;
        const dx = player.x - manholes[i][0], dz = player.z - manholes[i][1];
        if (dx * dx + dz * dz < 1600) { wantDeep = true; break; }
      }
    }
    if (hooks.setSewerDeepVisible) hooks.setSewerDeepVisible(wantDeep);
  }
  const cp = getEl('ao-compass');
  if (cp) {
    if (swimState.active) {
      const surf = getWaterHeightAt(player.x, player.z, t);
      const depth = Math.max(0, (surf !== null ? surf : 0.2) - player.y);
      setTextCached(cp, swimState.jet ? (ski.turbo ? 'JET SKI TURBO  ' : 'JET SKI  ') + Math.round(Math.hypot(swimState.vx,swimState.vz)*2.237) + ' MPH' : swimState.surfing ? 'SURFING' : swimState.submerged
        ? `Oâ‚‚ ${Math.round(swimState.oxygen)}% Â· DEPTH ${depth.toFixed(1)}M`
        : `SWIMMING Â· Oâ‚‚ ${Math.round(swimState.oxygen)}%`);
    } else {
      const twoPi = Math.PI * 2;
      const d = COMPASS_DIRS[((Math.round((((-player.yaw % twoPi) + twoPi) % twoPi) / (Math.PI / 4)))) % 8];
      setTextCached(cp, u ? `SEWERS Â· DEPTH ${Math.round(-player.y)}m` : `${d} Â· ALT ${Math.max(0, Math.round(player.y))}m`);
    }
  }
  const tp = getEl('ao-tip'); let msg = '';
  if (legBreak.active) {
    msg = legBreakPose().phase === 'rise' ? 'GETTING BACK UPâ€¦' : 'LEGS BUCKLED â€” CATCH YOUR BREATH';
  } else if (swimState.active && !swimState.jet && !swimState.surfing) {
    msg = swimState.submerged
      ? '[WASD] SWIM Â· LOOK â†‘â†“ TO AIM Â· [SPACE] UP Â· [C] DOWN Â· [SHIFT] FAST'
      : '[WASD] SWIM Â· [SPACE] UP / HOP OUT Â· [C] OR LOOK DOWN TO DIVE Â· [SHIFT] FAST';
  }
  if (tp) {
    const disp = msg ? 'block' : 'none';
    if (tp._disp !== disp) { tp._disp = disp; tp.style.display = disp; }
    setTextCached(tp, msg);
  }
  if (DEBUG_VOID) {
    initDebugVoid();
    const dn = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (_dbgVoidEl && dn - (auraFrame._dbgT || 0) > 100) {
      auraFrame._dbgT = dn;
      const th = terrainH(player.x, player.z);
      const fogD = scene.fog && Number.isFinite(scene.fog.density) ? scene.fog.density : -1;
      const bg = scene.background && scene.background.getHex ? scene.background.getHex() : -1;
      _dbgVoidEl.textContent =
        'y ' + player.y.toFixed(2) + '  th ' + th.toFixed(2) + '\n' +
        'under ' + u + '  fog ' + fogD.toFixed(4) + '\n' +
        'bg #' + (bg >>> 0).toString(16).padStart(6, '0');
    }
  }
}

hooks.getRightMountWorldPosition = (out) => fpRight.itemMount.getWorldPosition(out);
hooks.getPlayerVehicleEntryRig = () => playerRig;

export function applyLevelParams(data = levelData) {
  const p = data?.params;
  if (!p) return;
  for (const id of Object.keys(p.weapons || {})) {
    if (RIGHT_WEAPONS[id]) {
      const w = p.weapons[id];
      if (Number.isFinite(w.damage)) RIGHT_WEAPONS[id].damage = w.damage;
      if (Number.isFinite(w.cooldown)) RIGHT_WEAPONS[id].cooldown = w.cooldown;
      if (Number.isFinite(w.reach)) RIGHT_WEAPONS[id].reach = w.reach;
    }
  }
  if (p.player) {
    if (Number.isFinite(p.player.maxHp)) {
      gameState.maxHp = p.player.maxHp;
      gameState.hp = gameState.maxHp;
    }
    if (Number.isFinite(p.player.startCash)) {
      gameState.cash = p.player.startCash;
      gameState.interceptorChip = false;
    }
  }
  (p.vehicles?.gearCapsMph || []).forEach((mph, i) => {
    if (i < GEAR_CAPS_MPH.length && Number.isFinite(mph)) GEAR_CAPS_MPH[i] = mph;
  });
}

Object.assign(hooks, { resetTemple, syncEquippedMeshes, applyPlayerDamage, triggerMeteorLanding, triggerCinematicRespawn, syncFpVisibility, triggerDoorKick });
