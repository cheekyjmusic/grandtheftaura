import { mayaResidents, equipGuard, guardStep, tigers, updateTigers, hurtTiger } from './verdant.js';
import { storeLayout } from './storeLayout.js';
import { frontierModel } from './redrockModels.js';
import { kingpinFactory } from './worldGenCities.js';
import { jogHeading, poseNpcGuard } from './npcMotion.js';
import { makeMontResidents } from './montLife.js';
import { hamlets, villages, LOS_AURA_DZ } from './worldPlan.js';
import * as THREE from 'three';
import * as Physics from './physics.js';
import {
  AO, SFY, WORLD_BOUNDS, climb, collidesHorizontally, computeSupportFloor, crime, flashEdge,
  gameState, hooks, keys, meteorDrop, npcs, player, projectileWieners, pushFeed, rnd,
  sewerOK, stars, terrainH, under, worldBoxes
} from './state.js';

function getRapierCtx() {
  const R = Physics.RAPIER || globalThis.RAPIER;
  const world = Physics.world || (typeof Physics.getWorld === 'function' ? Physics.getWorld() : null);
  return (R && world) ? { R, world } : null;
}

function rapierGroundY(x, z, refY, fallbackFn, excludeCol = null) {
  if (typeof Physics.raycastGround === 'function') {
    const originY = (Number.isFinite(refY) ? refY : 2.0) + 1.35;
    const hit = Physics.raycastGround(x, originY, z, 3.6, excludeCol);
    if (hit && hit.normal && hit.normal.y > 0.35 && Number.isFinite(hit.distance)) {
      return originY - hit.distance;
    }
  }
  const fb = fallbackFn();
  return Number.isFinite(fb) ? fb : (Number.isFinite(refY) ? refY : 0.18);
}

function syncKinematicCapsule(entity, radius, halfHeight, centerY) {
  const ctx = getRapierCtx();
  if (!ctx) return;
  const { R, world } = ctx;
  if (!entity._rapierRb) {
    const rb = world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(entity.x, centerY, entity.z)
    );
    const col = world.createCollider(
      R.ColliderDesc.capsule(halfHeight, radius).setFriction(0.2).setRestitution(0.0),
      rb
    );
    entity._rapierRb = rb;
    entity._rapierCol = col;
  } else if (typeof entity._rapierRb.setNextKinematicTranslation === 'function') {
    entity._rapierRb.setNextKinematicTranslation({ x: entity.x, y: centerY, z: entity.z });
  } else {
    entity._rapierRb.setTranslation({ x: entity.x, y: centerY, z: entity.z }, true);
  }
}

function syncKinematicHull(entity, hx, hy, hz, centerY, yaw) {
  const ctx = getRapierCtx();
  if (!ctx) return;
  const { R, world } = ctx;
  const q = { x: 0, y: Math.sin(yaw * 0.5), z: 0, w: Math.cos(yaw * 0.5) };
  if (!entity._rapierRb) {
    const rb = world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(entity.x, centerY, entity.z).setRotation(q)
    );
    const col = world.createCollider(
      R.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.4).setRestitution(0.05),
      rb
    );
    entity._rapierRb = rb;
    entity._rapierCol = col;
  } else if (typeof entity._rapierRb.setNextKinematicTranslation === 'function') {
    entity._rapierRb.setNextKinematicTranslation({ x: entity.x, y: centerY, z: entity.z });
    entity._rapierRb.setNextKinematicRotation(q);
  } else {
    entity._rapierRb.setTranslation({ x: entity.x, y: centerY, z: entity.z }, true);
    entity._rapierRb.setRotation(q, true);
  }
}

function removeRapierEntity(entity) {
  if (!entity || !entity._rapierRb) return;
  const ctx = getRapierCtx();
  if (ctx) {
    try { ctx.world.removeRigidBody(entity._rapierRb); } catch (_) {}
  }
  entity._rapierRb = null;
  entity._rapierCol = null;
}

function checkVehicleStrike(x, y, z, radius, cooldownObj, dt, onHit) {
  if ((cooldownObj._vehHitCd || 0) > 0) {
    cooldownObj._vehHitCd -= dt;
    return;
  }
  for (let vi = 0; vi < vehicles.length; vi++) {
    const v = vehicles[vi];
    const spd = Math.abs(v.speed || 0);
    if (spd < 4.5) continue;
    const dx = x - v.x, dz = z - v.z;
    const hitR = radius + (v.isBus ? 1.85 : 1.35);
    if (dx * dx + dz * dz < hitR * hitR && Math.abs(y - (v.y || 0)) < 2.2) {
      cooldownObj._vehHitCd = 0.65;
      const impactYaw = Math.atan2(v.velX || Math.sin(v.yaw) * v.speed, v.velZ || Math.cos(v.yaw) * v.speed);
      const isLocalDriver = gameState.inCar && gameState.activeCarIndex === vi;
      onHit(spd, impactYaw, isLocalDriver);
      break;
    }
  }
}
import { camera, worldRoot } from './engine.js';
import { querySolidBoxes } from './worldkit.js';
import { sfx } from './audio.js';
import { traceSolid, RIGHT_WEAPONS, addLeftItemToBag, freeGeo, spawnParticles } from './items.js';
import { enterVehicle, vehicles } from './vehicles.js';
import {
  SKINS,
  HAIRS,
  SKIN_TONES,
  HAIR_COLORS,
  HAIRSTYLES,
  OUTFIT_PRESETS,
  buildCharacterRig,
  setCharacterLOD,
  buildPlayerRigMesh,
  createFirstPersonArm,
  buildHairMesh,
  createRandomCharacterParams,
  makeClothMat,
  makeSkinMat,
  disposeCharacterRig,
  buildSleepZzzGroup,
  makeFace,
  setFaceMood,
  addHair,
  buildCopCarMesh,
  buildDrivableCruiser,
  ratG,
  ratTG,
  ratM,
  buildRatMesh,
  buildBearMesh,
  buildDeerMesh,
  cachedStd,
  sharedSphereGeo,
  sharedCylGeo
} from './characterModels.js';

export {
  SKINS,
  HAIRS,
  SKIN_TONES,
  HAIR_COLORS,
  HAIRSTYLES,
  OUTFIT_PRESETS,
  buildCharacterRig,
  buildPlayerRigMesh,
  createFirstPersonArm,
  buildHairMesh,
  createRandomCharacterParams,
  makeClothMat,
  makeSkinMat,
  disposeCharacterRig,
  buildSleepZzzGroup,
  makeFace,
  setFaceMood,
  addHair,
  buildCopCarMesh,
  buildDrivableCruiser,
  ratG,
  ratTG,
  ratM,
  buildRatMesh,
  buildBearMesh,
  buildDeerMesh,
  cachedStd,
  sharedSphereGeo,
  sharedCylGeo
};

function hash01(n) {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
}

const SKIN_LIST = Object.values(SKIN_TONES);
const HAIR_LIST = [
  HAIR_COLORS.black, HAIR_COLORS.darkBrown, HAIR_COLORS.brown, HAIR_COLORS.chestnut,
  HAIR_COLORS.auburn, HAIR_COLORS.ginger, HAIR_COLORS.blonde, HAIR_COLORS.platinum
];
const SENIOR_HAIR = [HAIR_COLORS.gray, HAIR_COLORS.silver, HAIR_COLORS.white];
const ADULT_STYLES = HAIRSTYLES.filter((s) => s !== 'none');

const ROLE_OUTFITS = [
  [/TELLER|ANALYST/, { topStyle: 'suit', bottomStyle: 'pants', shoeStyle: 'dress', glasses: true }],
  [/GUARD|TSA OFFICER/, { topStyle: 'cop', bottomStyle: 'pants', shoeStyle: 'boots', hat: 'police_hat' }],
  [/VENDOR|CASHIER|SHOP WORKER|WAREHOUSE WORKER/, { topStyle: 'tshirt', bottomStyle: 'pants', shoeStyle: 'sneakers', hat: 'cap' }],
  [/DOCKWORKER|CREW|BAGGAGE|MARSHAL|ATTENDANT/, { topStyle: 'tshirt', bottomStyle: 'cargo', shoeStyle: 'boots', hat: 'cap' }],
  [/JOGGER/, { topStyle: 'tank', bottomStyle: 'shorts', shoeStyle: 'sneakers' }],
  [/LIFEGUARD|SURF|BEACH|PIER|SUNBATHER|SANDCASTLE/, { topStyle: 'tank', bottomStyle: 'shorts', shoeStyle: 'sandals' }],
  [/SKIER|SKI BANDIT/, { topStyle: 'jacket', bottomStyle: 'pants', shoeStyle: 'boots', hat: 'beanie' }],
  [/RANGER|POACHER/, { topStyle: 'jacket', bottomStyle: 'cargo', shoeStyle: 'boots' }]
];

function inferCharacterAppearance(npc = {}, overrides = {}) {
  const seed = Number.isFinite(npc.id)
    ? npc.id + 1
    : Math.abs(Math.round((npc.x || 0) * 13 + (npc.z || 0) * 29)) + 7;
  const pick = (arr, salt) => arr[Math.floor(hash01(seed * 17.3 + salt) * arr.length)];

  const rawAge = overrides.age ?? npc.age ?? 'adult';
  const age = rawAge === 'elder' ? 'senior' : rawAge;
  const nameUpper = String(npc.name || '').toUpperCase();
  const aggro = npc.aggro || 'passive';
  const roleMatch = ROLE_OUTFITS.find(([rx]) => rx.test(nameUpper))?.[1] || {};

  const hairstyle = overrides.hairstyle ?? npc.hairstyle ?? (
    npc.crackhead ? 'spiky'
      : age === 'child' ? pick(['short', 'parted', 'curly', 'afro', 'bob', 'ponytail', 'spiky'], 3.7)
      : age === 'senior' ? pick(['short', 'parted', 'none', 'bun', 'bob', 'curly'], 3.7)
      : (npc.clanId || aggro === 'thug') ? pick(['fade', 'buzz', 'short', 'spiky', 'mohawk', 'ponytail', 'afro'], 3.7)
      : pick(ADULT_STYLES, 3.7)
  );

  const defaultOutfit = npc.crackhead
    ? { topStyle: 'hoodie', bottomStyle: 'sweatpants', shoeStyle: 'sneakers', build: 'slim' }
    : (npc.clanId || aggro === 'thug')
    ? { topStyle: pick(['hoodie', 'jacket'], 4.3), bottomStyle: pick(['cargo', 'pants'], 4.7), shoeStyle: 'sneakers' }
    : age === 'child'
    ? { topStyle: 'tshirt', bottomStyle: pick(['shorts', 'pants'], 4.7), shoeStyle: 'sneakers' }
    : age === 'senior'
    ? { topStyle: 'longsleeve', bottomStyle: pick(['pants', 'skirt'], 4.7), shoeStyle: 'dress' }
    : hash01(seed * 21.7) < .16
    ? { topStyle: 'tank', bottomStyle: 'pants', shoeStyle: 'sneakers' }
    : {
        topStyle: pick(['tshirt', 'longsleeve', 'hoodie', 'jacket'], 4.3),
        bottomStyle: pick(['pants', 'cargo', 'shorts', 'sweatpants'], 4.7),
        shoeStyle: pick(['sneakers', 'boots', 'dress'], 5.1)
      };

  const baseHeight = age === 'child' ? 1.24 : age === 'teen' ? 1.62 : age === 'senior' ? 1.67 : 1.75;

  return {
    id: npc.id ?? seed,
    gender: overrides.gender ?? npc.gender ?? (hash01(seed * 9.7) < .5 ? 'female' : 'male'),
    irisColor: overrides.irisColor ?? npc.irisColor ?? pick([0x3b2a1a,0x593a22,0x526443,0x526879], 8.3),
    age,
    height: overrides.height ?? npc.height ?? Number((baseHeight + (hash01(seed * 13.9) - 0.5) * 0.14).toFixed(2)),
    build: overrides.build ?? npc.build ?? defaultOutfit.build ?? (
      (aggro === 'fighter' || npc.clanId) ? pick(['average', 'athletic', 'heavy'], 6.1)
        : age === 'child' ? 'average'
        : pick(['slim', 'average', 'athletic', 'heavy'], 6.1)
    ),
    skinColor: overrides.skinColor ?? overrides.skin ?? npc.skinColor ?? npc.skin ?? pick(SKIN_LIST, 1.1),
    hairColor: overrides.hairColor ?? overrides.hair ?? npc.hairColor ?? npc.hair ?? pick(age === 'senior' ? SENIOR_HAIR : HAIR_LIST, 2.3),
    hairstyle,
    topStyle: overrides.topStyle ?? npc.topStyle ?? roleMatch.topStyle ?? defaultOutfit.topStyle,
    bottomStyle: overrides.bottomStyle ?? npc.bottomStyle ?? roleMatch.bottomStyle ?? defaultOutfit.bottomStyle,
    shoeStyle: overrides.shoeStyle ?? npc.shoeStyle ?? roleMatch.shoeStyle ?? defaultOutfit.shoeStyle,
    hat: overrides.hat ?? npc.hat ?? roleMatch.hat ?? 'none',
    glasses: overrides.glasses ?? npc.glasses ?? roleMatch.glasses ?? (
      age === 'senior' ? hash01(seed * 15.1) < 0.42 : hash01(seed * 15.1) < 0.12
    ),
    visible: true
  };
}

export function buildNpcMeshRaw(shirt, pants, bandana, npc = {}) {
  const rig = buildCharacterRig({
    ...inferCharacterAppearance(npc),
    bodyColor: shirt ?? npc.shirt ?? 0x1e293b,
    accentColor: pants ?? npc.pants ?? 0x0f172a,
    cuffColor: npc.cuffColor ?? shirt ?? npc.shirt ?? 0x334155,
    undershirtColor: npc.undershirtColor ?? 0xf8fafc,
    visible: true
  });

  if (npc.role==='maya') equipGuard(rig.tpRig.userData);
  if (npc.role==='sentry') {
    for(const child of rig.tpRig.children)child.visible=false;
    const soldier=frontierModel('Sentry');
    soldier.rotation.y=Math.PI;
    rig.tpRig.add(soldier);
    rig.tpRig.userData.sentry=soldier;
  }
  const bandColor = bandana ?? npc.bandana;
  if (bandColor != null && rig.head) {
    const mat = makeClothMat(bandColor);
    const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.114, 0.103, 0.075, 12), mat);
    wrap.position.set(0, 0.056, 0.008);
    wrap.castShadow = true;
    const knot = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.045, 0.035), mat);
    knot.position.set(0, 0.056, -0.106);
    rig.head.add(wrap, knot);
  }
  return rig.tpRig;
}

export function buildNpcMesh(shirtOrParams = 0x1e293b, pants = 0x0f172a, bandana = null, opts = {}) {
  if (shirtOrParams && typeof shirtOrParams === 'object') {
    const p = shirtOrParams;
    return buildNpcMeshRaw(p.bodyColor ?? p.shirt ?? 0x1e293b, p.accentColor ?? p.pants ?? 0x0f172a, p.bandana ?? null, p);
  }
  return buildNpcMeshRaw(shirtOrParams, pants, bandana, opts);
}

export function buildNpcMeshLegacy(shirt, pants, bandana, opts = {}) {
  return buildNpcMeshRaw(shirt, pants, bandana, opts);
}

export function buildCopMesh(seed = 0) {
  const s = (Number.isFinite(seed) ? seed : 0) + 1;
  const pick = (arr, salt) => arr[Math.floor(hash01(s * 19.7 + salt) * arr.length)];
  const rig = buildCharacterRig({
    outfit: 'cop',
    age: 'adult',
    height: Number((1.75 + (hash01(s * 11.3) - 0.5) * 0.1).toFixed(2)),
    build: pick(['average', 'athletic', 'heavy'], 2.1),
    skinColor: pick(SKIN_LIST, 3.3),
    hairColor: pick(HAIR_LIST, 4.7),
    hairstyle: pick(['buzz', 'fade', 'short', 'parted'], 5.9),
    glasses: hash01(s * 7.7) < 0.18 ? 'sunglasses' : false,
    visible: true
  });

  if (rig.elbowR) {
    const gunMat = cachedStd(0x18181b, { roughness: 0.35, metalness: 0.75 });
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.085, 0.042), gunMat);
    grip.position.set(0, -0.28, 0.03);
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.036, 0.15), gunMat);
    barrel.position.set(0, -0.32, 0.08);
    rig.elbowR.add(grip, barrel);
  }
  return rig.tpRig;
}

export function attachDriverToVehicle(vehicleGroup, opts = {}) {
  const isCop = Boolean(opts.isCop || opts.police);
  const rig = buildCharacterRig(
    isCop
      ? { outfit: 'cop', age: 'adult', skinColor: opts.skinColor ?? SKIN_TONES.warm, hairColor: opts.hairColor ?? HAIR_COLORS.darkBrown, glasses: 'sunglasses', visible: true, ...opts }
      : { ...inferCharacterAppearance(opts, opts), bodyColor: opts.bodyColor ?? opts.shirt ?? 0x1e293b, accentColor: opts.accentColor ?? opts.pants ?? 0x0f172a, visible: true }
  );

  rig.hip.position.y = 0.52;
  rig.legL.rotation.x = rig.legR.rotation.x = 1.35;
  rig.kneeL.rotation.x = rig.kneeR.rotation.x = -1.35;
  rig.armL.rotation.set(0.95, 0, -0.18);
  rig.armR.rotation.set(0.95, 0, 0.18);
  rig.elbowL.rotation.x = rig.elbowR.rotation.x = 0.35;

  const off = opts.offset || { x: -0.36, y: 0.22, z: 0.12 };
  rig.tpRig.position.set(off.x, off.y, off.z);
  if (vehicleGroup?.add) vehicleGroup.add(rig.tpRig);
  return rig.tpRig;
}

export const CLAN_DEFS = {
  neon_vipers: {
    id: 'neon_vipers',
    name: 'NEON VIPERS',
    hex: '#a855f7',
    shirt: 0x7e22ce,
    pants: 0x0f172a,
    bandana: 0x38bdf8,
    inTurf: (x, z) => x >= -126 && x <= 126 && z <= -74 && z >= -176
  },
  redrock_scorpions: {
    id: 'redrock_scorpions',
    name: 'REDROCK SCORPIONS',
    hex: '#ef4444',
    shirt: 0xb91c1c,
    pants: 0x18181b,
    bandana: 0xfacc15,
    inTurf: (x, z) => (x >= 22 && x <= 126 && z >= 22 && z <= 78) || (x >= 595 && x <= 840 && z >= -1140 && z <= -810)
  },
  iron_jackals: {
    id: 'iron_jackals',
    name: 'IRON JACKALS',
    hex: '#f59e0b',
    shirt: 0xd97706,
    pants: 0x1e293b,
    bandana: 0xf8fafc,
    inTurf: (x, z) => (x >= -126 && x <= -64 && z >= -72 && z <= 18) || (x >= 24 && x <= 126 && z >= -72 && z <= -22)
  },
  harbor_syndicate: {
    id: 'harbor_syndicate',
    name: 'HARBOR SYNDICATE',
    hex: '#0ea5e9',
    shirt: 0x0f766e,
    pants: 0x0b1220,
    bandana: 0xfacc15,
    inTurf: (x, z) =>
      (x >= -120 && x <= 132 && z >= 460 + LOS_AURA_DZ && z <= 668 + LOS_AURA_DZ) ||
      (x >= -228 && x <= -138 && z >= 452 + LOS_AURA_DZ && z <= 676 + LOS_AURA_DZ)
  }
};

export const CLAN_LIST = Object.values(CLAN_DEFS);

export const NPC_ROSTER = [
  { name: 'DEALER VANCE', role: 'stationary', aggro: 'fighter', x: -5.6, z: -53.6, yaw: 0, shirt: 0x0284c7, pants: 0x0f172a, line: '"Take the Aura Apex GT Supercar out for a spin! Downshift [K] to spit exhaust flames!"' },
  { name: 'HOTDOG VENDOR', role: 'stationary', aggro: 'fighter', x: -39.9, z: -41.1, yaw: 0, shirt: 0xdc2626, pants: 0xf8fafc, line: '"Grab the Ballistic Hotdog Shooter in the back! Refill sausages at the vat or Plaza Cart!"' },
  { name: 'BANK TELLER MARCUS', role: 'stationary', aggro: 'passive', x: -1.8, z: -98.3, yaw: 0, shirt: 0x1e3a8a, pants: 0x0f172a, line: '"Welcome to Sunnyvale Reserve Bank. The vault is restricted to staff."' },
  { name: 'BANK GUARD REYES', role: 'stationary', aggro: 'fighter', x: 3.1, z: -92.5, yaw: -0.35, shirt: 0x0284c7, pants: 0x1e293b, line: '"Keep it peaceful inside the Reserve Bank, citizen."' },
  { name: 'OUTPOST ATTENDANT', role: 'stationary', aggro: 'fighter', x: 674, z: -929, yaw: 0, shirt: 0xd97706, pants: 0x1e293b, line: '"Watch out for the Redrock Scorpions around the desert outpost!"' },
  { name: 'PLAZA JOGGER MAYA', role: 'patrol', aggro: 'passive', x: -8.0, z: 10.0, yaw: 1.57, shirt: 0x10b981, pants: 0x1e293b, line: '"Central Plaza is a neutral safe zone—and there is a hotdog cart right across the fountain!"' },
  { name: 'DOCKWORKER HANK', role: 'patrol', aggro: 'fighter', x: 33.0, z: 34.0, yaw: 0, shirt: 0x0d9488, pants: 0x1e3a8a, line: '"Careful in the Harbor Yard—the Redrock Scorpions guard those containers!"' },
  { name: 'NEIGHBOR SAM', role: 'patrol', aggro: 'passive', x: -12.0, z: 35.0, yaw: -1.57, shirt: 0x7c3aed, pants: 0x1e293b, line: '"Crouching [C] keeps you low-profile and catches your breath three times faster."' },
  { name: 'COURIER LEO', role: 'patrol', aggro: 'fighter', x: -64.0, z: 16.5, yaw: 1.57, shirt: 0x2563eb, pants: 0x0f172a, line: '"Downtown is Neon Vipers turf—they hunt anyone trespassing on their blocks!"' },
  { name: 'VIPER LOOKOUT JAX', role: 'clan', clanId: 'neon_vipers', x: -42.0, z: -86.0, yaw: 0, line: '"NEON VIPER: Who let you into Downtown?! Get him!"' },
  { name: 'VIPER ENFORCER KIRA', role: 'clan', clanId: 'neon_vipers', x: 38.0, z: -88.0, yaw: Math.PI, line: '"NEON VIPER: Spotter confirmed—swarm the intruder!"' },
  { name: 'VIPER RUNNER ZED', role: 'clan', clanId: 'neon_vipers', x: -16.0, z: -122.0, yaw: 1.57, line: '"NEON VIPER: Nobody walks through Viper territory uninvited!"' },
  { name: 'VIPER CAPTAIN NYX', role: 'clan', clanId: 'neon_vipers', x: 46.0, z: -128.0, yaw: -1.57, line: '"NEON VIPER: Lock down the block! Corner them!"' },
  { name: 'SCORPION GUARD ROCCO', role: 'clan', clanId: 'redrock_scorpions', x: 40.0, z: 40.0, yaw: -1.57, line: '"SCORPION: This harbor yard belongs to the Redrock Scorpions!"' },
  { name: 'SCORPION BRAWLER TAZ', role: 'clan', clanId: 'redrock_scorpions', x: 52.0, z: 52.0, yaw: 3.14, line: '"SCORPION: Intruder spotted by the containers! Beat him down!"' },
  { name: 'SCORPION RAIDER VEX', role: 'clan', clanId: 'redrock_scorpions', x: 666, z: -934, yaw: -1.57, line: '"SCORPION: You wandered into Redrock desert turf!"' },
  { name: 'SCORPION SCOUT DRAKE', role: 'clan', clanId: 'redrock_scorpions', x: 694, z: -924, yaw: 0, line: '"SCORPION: Sound the alarm—outsider on Route 66!"' },
  { name: 'JACKAL PATROL COLE', role: 'clan', clanId: 'iron_jackals', x: -84.0, z: -42.0, yaw: 1.57, line: '"IRON JACKAL: Wrong neighborhood, pal! Get him!"' },
  { name: 'JACKAL BRUISER GRIT', role: 'clan', clanId: 'iron_jackals', x: -88.0, z: -10.0, yaw: 0, line: '"IRON JACKAL: Eyes sharp—someone is sneaking through Westside!"' },
  { name: 'JACKAL SENTRY FANG', role: 'clan', clanId: 'iron_jackals', x: 42.0, z: -38.0, yaw: -1.57, line: '"IRON JACKAL: Brickwood is Jackal territory! Take him out!"' }
];

NPC_ROSTER.push(...makeExtraRoster());
NPC_ROSTER.push(...makeNorthernRoster());
NPC_ROSTER.push(...makeSewerRoster());
NPC_ROSTER.push(...makeSunnyvaleResidents());
NPC_ROSTER.push(...makeRegionResidents());
NPC_ROSTER.push(...mayaResidents());
for (const [x,z,yaw] of [[793,-1198,0],[809,-1198,0],[685,-1271,1.57],
  [692,-1245,1.57],[798,-1334,0],[812,-1334,0],[887,-1346,-1.57],[838,-1234,-1.57]]) {
  NPC_ROSTER.push({name:'REDROCK SENTRY '+x,role:'sentry',aggro:'fighter',x,z,yaw,height:1.87,
    shirt:0x968662,pants:0x6a6142,line:'"Airfield security. Keep your weapon holstered."'});
}
NPC_ROSTER.push(...makeMontResidents());

function makeNpcRecord(def, idx) {
  const clan = def.clanId ? CLAN_DEFS[def.clanId] : null;
  const x = def.x, z = def.z, hp = npcHpFor(def, clan);
  return {
    id: idx, name: def.name, role: def.role, aggro: clan ? 'clan' : (def.aggro || 'passive'),
    jogRoute: def.jogRoute || null, jogWaypoint: def.jogWaypoint || 0, jogSpeed: def.jogSpeed || 3.8, combatReadyTimer: 0, wasInCombat: false,
    clanId: def.clanId || null, homeX: x, homeZ: z, homeYaw: def.yaw || 0, x, z,
    y: def.y ?? (def.sewer ? SFY + 0.02 : 0.18), yaw: def.yaw || 0,
    shirt: clan ? clan.shirt : def.shirt, pants: clan ? clan.pants : def.pants,
    bandana: clan ? clan.bandana : null, line: def.line,
    age: def.age || 'adult', gender: def.gender, skin: def.skin, hair: def.hair, hairstyle: def.hairstyle,
    topStyle: def.topStyle, bottomStyle: def.bottomStyle, shoeStyle: def.shoeStyle,
    hat: def.hat, glasses: def.glasses, height: def.height, build: def.build,
    sewer: !!def.sewer, crackhead: !!def.crackhead, homeRadius: def.homeRadius || 0,
    homeless: !!def.homeless, barks: def.barks || null, wakeBarks: def.wakeBarks || null, barkTimer: 3 + hash01(idx * 8.3) * 12,
    buildingId: def.buildingId || null, lifeId: def.lifeId || 0,
    begTimer: 2 + hash01(idx) * 4, snatchTimer: 0,
    wallet: 0, picked: false, pickCool: 0, fleeTimer: 0, kvx: 0, kvz: 0,
    mesh: null, spawned: false, walkCycle: Math.random() * 6,
    turnTimer: 2 + Math.random() * 4, stunTimer: 0, hostile: false,
    alertState: 'patrol', searchX: x, searchZ: z, searchTimer: 0,
    attackCooldown: 0, punchTimer: 0, punchDuration: 0.38, punchSide: 0, punchType: 'jab',
    stanceSide: idx % 2 === 0 ? 1 : -1,
    combatStrafeDir: idx % 2 === 0 ? 1 : -1, combatStrafeTimer: 1.2 + hash01(idx * 6.1) * 2.0,
    npcTarget: null, brawlCooldown: 4 + hash01(idx * 4.9) * 8,
    hp, maxHp: hp,
    asleep: false, sleepTimer: 0, sleepZGroup: null, isKnockedElder: false,
    temperament: npcTemperamentFor(def, clan), phoneTimer: 0, calledCops: false,
    idleStyle: Math.floor(hash01(idx * 4.1) * 5), idleTimer: 1.5 + hash01(idx * 5.3) * 4.5,
    pauseTimer: 0, postGoalX: x, postGoalZ: z,
    waveTimer: 0, waveYaw: 0,
    chatTimer: 3 + hash01(idx * 2.7) * 6, chatCooldown: 2 + hash01(idx * 3.9) * 6,
    chatTarget: null, chatLine: '', chatGesture: 0, chatTurnTimer: 0, chatSpeaker: false
  };
}

NPC_ROSTER.forEach((def) => npcs.push(makeNpcRecord(def, npcs.length)));

const buildingNPCs = [];
const BUILDING_NPC_PREFABS = new Set([
  'bld_house', 'bld_block', 'bld_warehouse', 'bld_strip', 'bld_adobe', 'bld_stilt_hut',
  'house_walkin', 'house_suburban', 'gas_station', 'shop_hotdog', 'shop_pawn', 'shop_bank', 'shop_dealer',
  'shop_armory', 'shop_diner', 'apartment_block', 'surf_shop'
]);

import { makeStreetLifeDefs, makeCoreLifeDefs, extraOccupants, extraStripStaff } from './npcLife.js';
import { stripShopKinds } from './worldObjects/interiors.js';

export function resetBuildingNPCs() {
  for (const npc of buildingNPCs) {
    npc._removed = true;
    despawnNpc(npc);
    const index = npcs.indexOf(npc);
    if (index >= 0) npcs.splice(index, 1);
  }
  buildingNPCs.length = 0;
}

export function registerBuildingNPCs(placements) {
  resetBuildingNPCs();
  for (const placement of placements) {
    const row = placement.row;
    if (!row || row.kingpinHideout || !BUILDING_NPC_PREFABS.has(row.prefab)) continue;
    const xf = placement.xf;
    if (!xf) continue;
    const scale = xf.s || 1;
    const defaults = {
      house_walkin: [15, 12.5], house_suburban: [16, 13.5], gas_station: [14, 10],
      shop_hotdog: [11.4, 9.6], shop_pawn: [22, 18], shop_bank: [25, 21], shop_dealer: [64, 32],
      shop_armory: [20, 22], shop_diner: [10, 10], apartment_block: [24, 24]
    };
    const [defaultW, defaultD] = defaults[row.prefab] || [10, 9];
    const w = row.w || defaultW, d = row.d || defaultD;
    const rotation = row.prefab === 'gas_station' ? (Number(row.yaw) || 0) : (xf.ry || 0);
    const c = Math.cos(rotation), s = Math.sin(rotation);
    const at = (lx, lz) => row.prefab === 'gas_station'
      ? { x: xf.x + (c * lx - s * lz) * scale, z: xf.z + (s * lx + c * lz) * scale }
      : { x: xf.x + (c * lx + s * lz) * scale, z: xf.z + (-s * lx + c * lz) * scale };
    const occupants = [];
    const resident = (name, lx = w * 0.28, lz = d * 0.28) => occupants.push({ name, role: 'resident', shirt: 0x2563eb, pants: 0x1e293b, ...at(lx, lz) });
    const shopWorker = (name, lx, lz) => occupants.push({ name, role: 'worker', shirt: 0x16a34a, pants: 0x1e293b, topStyle: 'tshirt', ...at(lx, lz) });
    const shopper = (name, lx, lz, radius = 3.2) => occupants.push({ name, role: 'shopper', homeRadius: radius, shirt: 0xd97706, pants: 0x334155, ...at(lx, lz) });

    if (row.prefab === 'surf_shop') {
      occupants.push({ name: 'KAI THE SURFER', role: 'worker', shirt: 0x06b6b8, pants: 0xff714d,
        topStyle: 'tshirt', bottomStyle: 'shorts', hair: 0xe4b765, homeRadius: 0.05,
        line: 'Boards are $10. Press U to ride when you hit the water.', ...at(0, -3.5) });
    } else if (row.prefab === 'bld_warehouse' && row.store) {
      const { checkout, tillZ, center } = storeLayout(w, d);
      shopWorker('SUPERMARKET CASHIER', checkout[0] + 1.1, tillZ + .72);
      shopper('SUPERMARKET SHOPPER', -w * .26, tillZ, 3.8);
      shopper('GROCERY SHOPPER', -w * .23, center, 4.0);
      shopper('FRESH FOOD SHOPPER', w * .23, center, 4.0);
    } else if (row.prefab === 'shop_pawn') {
      occupants.push({ name: 'VIC THE PAWNBROKER', gender: 'male', hairstyle: 'short', topStyle: 'longsleeve', bottomStyle: 'pants', role: 'stationary', shirt: 0x334b37, pants: 0x463b31, line: 'What have you got for me?', ...at(0,-7.1) });
    } else if (row.prefab === 'shop_hotdog') {
      const hasAuthoredNpc = npcs.some((npc) => !npc.buildingId
        && Math.abs(npc.x - xf.x) < w / 2 && Math.abs(npc.z - xf.z) < d / 2);
      if (!hasAuthoredNpc) {
        shopWorker('HOTDOG COOK', -2.4, -0.5);
        shopper('HOTDOG CUSTOMER', 2.4, 1.2, 1.8);
      }
    } else if (row.prefab === 'shop_diner') {
      shopWorker('DINER COOK', -w * 0.25, -d * 0.28);
      shopper('DINER CUSTOMER', w * 0.2, d * 0.15, 2.2);
    } else if (row.prefab === 'shop_armory' || row.prefab === 'shop_bank' || row.prefab === 'shop_dealer') {
      const hasAuthoredNpc = npcs.some((npc) => !npc.buildingId
        && Math.abs(npc.x - xf.x) < w / 2 && Math.abs(npc.z - xf.z) < d / 2);
      if (!hasAuthoredNpc) {
        shopWorker(row.prefab === 'shop_bank' ? 'BANK TELLER' : row.prefab === 'shop_dealer' ? 'CAR DEALER' : 'ARMORY CLERK', 0, -d * 0.2);
        shopper(row.prefab === 'shop_dealer' ? 'CAR SHOPPER' : 'CUSTOMER', w * 0.2, d * 0.15, 2.5);
      }
    } else if (row.prefab === 'apartment_block') {
      resident('APARTMENT RESIDENT', 0, -d * 0.12);
    } else if (row.prefab === 'gas_station') {
      shopWorker('GAS STATION CLERK', -6.75, -0.5);
      shopper('FUEL CUSTOMER', -15.5, 2.0, 2.5);
    } else if (row.prefab === 'house_walkin' || row.prefab === 'house_suburban') {
      resident('HOMEOWNER', 0, -d * 0.12);
    } else if (row.prefab === 'bld_strip') {
      // one employee per unit, behind that unit's counter (layout: worldObjects/interiors.js furnishStrip)
      const nUnits = Math.max(2, Math.floor(w / 8));
      extraStripStaff(row, w, d, nUnits, stripShopKinds(w, d, nUnits), at, (def) => occupants.push({ shirt: 0x16a34a, pants: 0x1e293b, ...def }));
    } else if (row.prefab === 'bld_block' && row.ground !== 'lobby') {
      shopWorker('SHOP WORKER', w * 0.28, -d * 0.12);
      shopper('CUSTOMER', -w * 0.12, d * 0.18, 3.5);
    } else if (row.prefab === 'bld_warehouse') {
      shopWorker('WAREHOUSE WORKER', 0, -d * 0.12);
    } else {
      resident(row.prefab === 'bld_stilt_hut' ? 'ISLAND RESIDENT' : 'LOCAL RESIDENT');
    }

    extraOccupants(row, w, d, at, (def) => occupants.push({ pants: 0x1e293b, shirt: 0x2563eb, ...def }));

    for (const def of occupants) {
      const floorOffset = row.prefab === 'gas_station' ? 0.42 : row.prefab === 'bld_stilt_hut' ? 1.92 : 0.12;
      def.y = (row.cabin || row.prefab === 'gas_station' ? row.baseY ?? xf.y : xf.y) + floorOffset * scale;
      def.yaw = Math.atan2(xf.x - def.x, xf.z - def.z);
      def.buildingId = placement.id;
      const npc = makeNpcRecord(def, 100000 + buildingNPCs.length);
      npc.pawnOwner = row.prefab === 'shop_pawn';
      npc.surfVendor = row.prefab === 'surf_shop' && def.role === 'worker';
      npcs.push(npc);
      buildingNPCs.push(npc);
    }
  }
}

/**
 * Street life: bus-stop passengers, food-cart vendors, shop staff outside the buildings, camp
 * residents ("homeless"), construction crews, picnickers... See npcLife.js for the rules.
 * They live in `buildingNPCs` so resetBuildingNPCs() (called on every world rebuild) removes them.
 */
export function registerStreetLifeNPCs(placements) {
  const defs = [...makeStreetLifeDefs(placements), ...makeCoreLifeDefs()];
  for (const def of defs) {
    def.y = def.y ?? 0.18;
    const npc = makeNpcRecord(def, 200000 + def.lifeId);
    if (def.sleeper) {
      npc.asleep = true;
      npc.permaSleep = true;          // wakes when the player walks up (see updateNPCs)
      npc.sleepTimer = 1e9;
      npc.hostile = false;
    }
    npcs.push(npc);
    buildingNPCs.push(npc);
  }
  return defs.length;
}

function npcPosition(npc, height = 1) {
  return { x: npc.x, y: (npc.y ?? npc.mesh?.position.y ?? 0.18) + height, z: npc.z };
}

export function damageNpcBase(npc, amount, knockYaw) {
  if (!npc || npc.asleep) return;
  sfx.hit(npcPosition(npc));
  spawnParticles(npc.x, (npc.y || 0.18) + 1.0, npc.z, 0xef4444, 6, 4);
  if (npc.age === 'elder') {
    npc.hp = 0;
    npc.asleep = true;
    npc.hostile = false;
    npc.alertState = 'patrol';
    npc.sleepTimer = 18.0;
    npc.stunTimer = 0;
    npc.phoneTimer = 0;
    npc.npcTarget = null;
    npc.chatTarget = null;
    npc.isKnockedElder = true;
    removeRapierEntity(npc);
    pushFeed(`${npc.name} WAS KNOCKED TO THE GROUND!`, 'border-l-amber-500');
    if (!npc.picked) {
      const lt = lootFor(npc, 0.5);
      npc.picked = true;
      npc.pickCool = 90;
      if (lt > 0) {
        gameState.cash += lt;
        pushFeed(`+$${lt} DROPPED FROM ${npc.name}`, 'border-l-emerald-400');
      }
    }
    return;
  }
  npc.hp = Math.max(0, npc.hp - amount);
  npc.stunTimer = 0.45;
  const kf = Math.min(16, 5 + amount * 0.09);
  npc.kvx = (npc.kvx || 0) + Math.sin(knockYaw) * kf;
  npc.kvz = (npc.kvz || 0) + Math.cos(knockYaw) * kf;
  if (npc.hp <= 0) {
    npc.asleep = true;
    npc.hostile = false;
    npc.alertState = 'patrol';
    npc.sleepTimer = 22.0;
    npc.stunTimer = 0;
    npc.phoneTimer = 0;
    npc.npcTarget = null;
    npc.chatTarget = null;
    removeRapierEntity(npc);
    if (npc.mesh && !npc.sleepZGroup) {
      const zzz = buildSleepZzzGroup();
      zzz.position.set(npc.x, (npc.y || 0.18) + 0.67, npc.z);
      worldRoot.add(zzz);
      npc.sleepZGroup = zzz;
    }
    if (!npc.picked) {
      const lt = lootFor(npc, 0.5);
      npc.picked = true;
      npc.pickCool = 90;
      if (lt > 0) {
        gameState.cash += lt;
        pushFeed(`+$${lt} FROM ${npc.name}'S POCKETS`, 'border-l-emerald-400');
      }
    }
    sfx.sleepChime(npcPosition(npc));
    pushFeed(`${npc.name} WENT TO SLEEP! (Zzz)`, 'border-l-sky-400');
    return;
  }
  if (npc.role==='maya') return;
  const temper = npc.temperament
    || (npc.clanId || npc.aggro === 'fighter' || npc.aggro === 'thug' ? 'fighter' : 'flee');

  if (temper === 'fighter') {
    npc.aggro = npc.clanId ? 'clan' : 'fighter';
    npc.hostile = true;
    npc.alertState = 'chasing';
    npc.phoneTimer = 0;
    npc.chatTarget = null;
    pushFeed(`${npc.name} SQUARED UP! "YOU WANT SOME?!"`, 'border-l-rose-500');
    if (npc.clanId) {
      for (const ally of npcs) {
        if (ally.clanId !== npc.clanId || ally.asleep) continue;
        const adx = ally.x - npc.x, adz = ally.z - npc.z;
        if (adx * adx + adz * adz < 1156) {
          ally.hostile = true;
          ally.alertState = 'chasing';
          ally.searchX = player.x;
          ally.searchZ = player.z;
        }
      }
    }
  } else if (temper === 'callcops') {
    npc.hostile = false;
    npc.alertState = 'patrol';
    npc.fleeTimer = 0;
    npc.phoneTimer = 2.4;
    npc.calledCops = false;
    npc.chatTarget = null;
    sfx.playAt('click', npcPosition(npc, 1.5), 0.34, 1.24);
    pushFeed(`${npc.name} IS CALLING THE POLICE!`, 'border-l-sky-500');
  } else {
    npc.hostile = false;
    npc.alertState = 'patrol';
    npc.phoneTimer = 0;
    npc.fleeTimer = 9;
    npc.chatTarget = null;
    pushFeed(`${npc.name} SCREAMED AND BOLTED!`, 'border-l-amber-400');
  }
}

export let activeClanAlertText = '';
const npcSpawnQueue = [];
const preparedRigs = new WeakMap();

// Build a few real spawn candidates without activating AI or adding them
// to the menu scene. Their materials can link alongside the player's.
export async function prepareNearbyRigs(visit, slice, focus = player) {
  const candidates = [];
  for (const npc of npcs) {
    if (npc.sewer || npc.spawned || npc._removed) continue;
    const radius = npc.buildingId ? 52 : 82;
    if ((npc.x - focus.x) ** 2 + (npc.z - focus.z) ** 2 >= radius ** 2) continue;
    candidates.push(npc);
  }
  // Cover the extra lens/frame pipelines within the same four-rig budget.
  const glasses = candidates.findIndex(n => inferCharacterAppearance(n).glasses);
  if (glasses >= 4) candidates[3] = candidates[glasses];
  for (const npc of candidates.slice(0,4)) {
    const rig = buildNpcMeshRaw(npc.shirt, npc.pants, npc.bandana, npc);
    preparedRigs.set(npc, rig);
    rig.traverseVisible(visit);
    await slice();
  }
}

// Distance-based NPC LOD: full detail + shadows up close, shadows dropped in the
// mid band, and hidden once past the fog (they despawn shortly after anyway).
const NPC_LOD_MID2 = 35 * 35;
const NPC_LOD_FAR2 = 118 * 118;
function ensureNpcLodCache(npc) {
  if (npc._lodMeshes) return;
  const meshes = [];
  npc.mesh.traverse((o) => { if (o.isMesh) meshes.push(o); });
  npc._lodMeshes = meshes;
  npc._lodShadow = null;
}
function updateNpcLod(npc, canSwitch) {
  ensureNpcLodCache(npc);
  const dx = npc.x - camera.position.x;
  const dy = (npc.y || 0) - camera.position.y;
  const dz = npc.z - camera.position.z;
  const d2 = dx * dx + dy * dy + dz * dz;
  // Bound geometry rebuilds during crowds and avoid thrashing at the boundary.
  const lod = npc.mesh.userData.lodState?.current;
  const switchTo = lod === 'medium' && d2 > 24 ** 2 ? 'low'
    : lod === 'low' && d2 < 19 ** 2 ? 'medium' : null;
  const changed = canSwitch && switchTo && setCharacterLOD(npc.mesh, switchTo);
  if (changed) npc._lodShadow = null;
  if (d2 < NPC_LOD_MID2) {
    if (!npc.mesh.visible) npc.mesh.visible = true;
    if (npc._lodShadow !== true) {
      for (const m of npc._lodMeshes) m.castShadow = true;
      npc._lodShadow = true;
    }
  } else if (d2 >= NPC_LOD_FAR2) {
    if (npc.mesh.visible) npc.mesh.visible = false;
  } else {
    if (!npc.mesh.visible) npc.mesh.visible = true;
    if (npc._lodShadow !== false) {
      for (const m of npc._lodMeshes) m.castShadow = false;
      npc._lodShadow = false;
    }
  }
  return changed;
}

const _targets = [];
const _targetPool = [];
let _allTargetsCache = null;
let _allTargetsCacheTime = -1;
const _nearResult = { tgt: null, dist: Infinity };
function pooledTarget(i) {
  let t = _targetPool[i];
  if (!t) {
    t = { id: 'local', x: 0, y: 0, z: 0, crouching: false, inCar: false, local: false, carY: 0 };
    _targetPool[i] = t;
  }
  return t;
}
function fillTargets(mode) {
  _targets.length = 0;
  const me = pooledTarget(0);
  me.id = hooks.mpLocalId();
  me.x = player.x; me.y = player.y; me.z = player.z;
  me.crouching = !!player.crouching;
  me.inCar = !!gameState.inCar;
  me.weapon=gameState.activeRightWeapon;
  me.local = true;
  const activeCar = gameState.inCar ? vehicles[gameState.activeCarIndex] : null;
  me.carY = activeCar ? activeCar.y : player.y;
  _targets.push(me);
  if (hooks.mpIsHost()) {
    let i = 1;
    for (const t of hooks.mpTargets()) {
      if (mode === 'sewer' && !(t.y < -1.2)) continue;
      const o = pooledTarget(i++);
      o.id = t.id; o.x = t.x; o.y = t.y; o.z = t.z;
      o.crouching = !!t.crouching; o.inCar = !!t.inCar; o.local = false;
      o.weapon=t.weapon;
      o.carY = t.carY === undefined ? t.y : t.carY;
      _targets.push(o);
    }
  }
  return _targets;
}
function nearestTo(x, z, targets = _targets) {
  let best = targets[0], bd = Infinity;
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    const dx = t.x - x, dz = t.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bd) { bd = d2; best = t; }
  }
  _nearResult.tgt = best;
  _nearResult.dist = Math.sqrt(bd);
  _nearResult.distSq = bd;
  return _nearResult;
}
function nearestSqTo(x, z, targets = _targets) {
  let best = targets[0], bd = Infinity;
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    const dx = t.x - x, dz = t.z - z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bd) { bd = d2; best = t; }
  }
  _nearResult.tgt = best;
  _nearResult.distSq = bd;
  return _nearResult;
}
function getAllTargets(now) {
  if (_allTargetsCache && _allTargetsCacheTime === now) return _allTargetsCache;
  _allTargetsCache = fillTargets('all').slice();
  _allTargetsCacheTime = now;
  return _allTargetsCache;
}

// Rendered facing eases toward the AI heading along the shortest arc (the AI snaps
// npc.yaw and adds raw wobble, which made bodies pop and spin the long way round).
function smoothFacing(npc, dt) {
  const target = npc.yaw + Math.PI;
  if (!Number.isFinite(npc.visYaw)) npc.visYaw = target;
  let d = target - npc.visYaw;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  npc.visYaw += d * (1 - Math.exp(-16 * Math.min(dt, 0.1)));
  return npc.visYaw;
}

function clearReach(a,b) {
  return !traceSolid(a.x,(a.y??.18)+1.03,a.z,b.x,(b.y??.18)+1.03,b.z).nearestBox;
}
function landStrike(n,t){
  const hit=n.commit;
  n.commit=null;
  if(!t || t.inCar || meteorDrop.active || n.asleep || n.stunTimer>0 || !n.hostile && n.alertState!=='chasing')return;
  const dx=t.x-n.x,dz=t.z-n.z,d=Math.hypot(dx,dz);
  if(d>2.18 || Math.abs(t.y-n.y)>1.38 || dx*Math.sin(hit.yaw)+dz*Math.cos(hit.yaw)<d*.48 || !clearReach(n,t))return;
  if(!t.local){
    hooks.mpHitPlayer(t.id,hit.amount,n.name);
    if(n.aggro==='thug'&&Math.random()<.35){
      const stolen=10+Math.floor(Math.random()*30);n.wallet=(n.wallet||0)+stolen;
      hooks.mpWorldEvent({t:'mugged',targetId:t.id,amount:stolen,npcName:n.name});
    }
    return;
  }
  hooks.applyPlayerDamage(hit.amount,n.name);
  if(n.aggro==='thug' && gameState.cash>0 && Math.random()<.35){
    const stolen=Math.min(gameState.cash,10+Math.floor(Math.random()*30));
    gameState.cash-=stolen;n.wallet=(n.wallet||0)+stolen;
    pushFeed(n.name+' MUGGED YOU  /  -$'+stolen,'border-l-rose-500');
  }
}
hooks.npcBlast=(p,radius=10)=>{
  for(const n of npcs) {
    if(!n.spawned || !n.mesh) continue;
    const x=n.x-p.x,z=n.z-p.z;
    const force=1-Math.hypot(x,n.y+.9-p.y,z)/radius;
    if(force<=0 || force<(n.flight?.force??0)) continue;
    const angle=Math.atan2(x,z);
    n.flight={force,vx:16*force*Math.sin(angle),vz:16*force*Math.cos(angle),vy:13*force};
    removeRapierEntity(n);
  }
};

function stepNpcFlight(n,i,dt) {
  const f=n.flight;
  const x=n.x+f.vx*dt,z=n.z+f.vz*dt;
  if(npcMoveBlocked(n,x,z,i)) f.vx=f.vz=0;
  else { n.x=x; n.z=z; }
  n.y+=(f.vy-12*dt)*dt;
  f.vy-=24*dt;
  const floor=n.sewer ? SFY+.02 : snapNpcGround(n);
  if(n.y<=floor && f.vy<=0) {
    n.y=floor;
    n.flight=null;
    n.stunTimer=.65;
  }
  n.mesh.position.set(n.x,n.y,n.z);
  n.mesh.rotation.x=n.flight ? -Math.min(1.4,(n.y-floor)*.65) : 0;
  if(n.sleepZGroup) n.sleepZGroup.position.set(n.x,n.y+.67,n.z);
}

const activeRoster = [];
let lastSecurityWarning=-Infinity;
export function updateNPCs(dt, elapsed) {
  const SPAWN_DIST = 82, DESPAWN_DIST = 130;
  const INTERIOR_SPAWN_DIST = 52, INTERIOR_DESPAWN_DIST = 78;
  const MAX_LIVE_NPCS = 120;
  const SEWER_SPAWN = 46, SEWER_DESPAWN = 62;
  const targets = getAllTargets(elapsed);
  let committed=0;
  // Spawning is queued until after movement. Preserve roster order and
  // recheck despawns in the loop, including NPCs removed earlier this tick.
  activeRoster.length = 0;
  for (let i = 0; i < npcs.length; i++) {
    const n = npcs[i];
    if (!n.spawned) continue;
    activeRoster.push(i);
    if (n.commit && !n.asleep) committed++;
  }
  const playerUnderground = under();

  updateTigers(dt,elapsed,traceSolid);
  for (const a of tigers) if (a.state!=='dead') {
    checkVehicleStrike(a.x,a.y,a.z,.6,a,dt,(speed,yaw)=>damageWildlife(a,Math.round(speed*8),yaw));
  }
  if (hooks.mpIsGuest()) { hooks.mpGuestNpcFrame(dt, elapsed); return; }
  let currentClanAlert = '';
  for (const clan of CLAN_LIST) {
    if (clan.inTurf(player.x, player.z)) {
      currentClanAlert = `${clan.name} TERRITORY — THEY ARE LOOKING FOR INTRUDERS!`;
      break;
    }
  }

  let liveNpcs = 0;
  let canSwitchLod = true;
  for (let i = 0; i < npcs.length; i++) {
    const npc = npcs[i];
    // Far, not-yet-spawned NPCs only need re-checking every few frames (nobody crosses 60m in 8 frames).
    if (npc._skip > 0 && !npc.spawned) { npc._skip--; continue; }
    const { tgt, dist: distToPlayer, distSq: distSqToPlayer } = nearestTo(npc.x, npc.z, targets);
    // Interior occupants are only ever seen through windows/doors: spawn them late, drop them early.
    const spawnD = npc.buildingId ? INTERIOR_SPAWN_DIST : SPAWN_DIST;
    const despawnD = npc.buildingId ? INTERIOR_DESPAWN_DIST : DESPAWN_DIST;
    if (!npc.spawned && !npc.sewer && distSqToPlayer > (spawnD + 60) * (spawnD + 60)) npc._skip = npc._skip === undefined ? 8 - (i & 7) : 8;
    if (npc.spawned) liveNpcs++;

    if (npc.sewer) {
      if (!npc.spawned && playerUnderground && distSqToPlayer < SEWER_SPAWN * SEWER_SPAWN) {
        if (!npc.queued) { npc.queued = true; npcSpawnQueue.push(npc); }
        continue;
      }
      if (npc.spawned && (!playerUnderground || distSqToPlayer > SEWER_DESPAWN * SEWER_DESPAWN)) {
        despawnNpc(npc);
        continue;
      }
    } else {
      if (!npc.spawned && distSqToPlayer < spawnD * spawnD) {
        if (!npc.queued) { npc.queued = true; npcSpawnQueue.push(npc); }
        continue;
      } else if (npc.spawned && distSqToPlayer > despawnD * despawnD) {
        despawnNpc(npc);
        continue;
      }
    }
    if (!npc.spawned || !npc.mesh) continue;

    if(npc.flight) { stepNpcFlight(npc,i,dt); continue; }
    if (updateNpcLod(npc, canSwitchLod)) canSwitchLod = false;

    // Ambient chatter: vendors, beggars, clerks call out to a player who walks past.
    if (npc.barks && !npc.asleep && !npc.hostile && npc.fleeTimer <= 0) {
      npc.barkTimer -= dt;
      if (npc.barkTimer <= 0) {
        npc.barkTimer = 14 + Math.random() * 18;
        if (distToPlayer < 7.5) pushFeed(`${npc.name}: "${npc.barks[(Math.random() * npc.barks.length) | 0]}"`, 'border-l-slate-300');
      }
    }

    if (Math.abs(npc.kvx) + Math.abs(npc.kvz) > 0.05) {
      const kx = npc.x + npc.kvx * dt, kz = npc.z + npc.kvz * dt;
      if (!npcMoveBlocked(npc, kx, kz, i)) { npc.x = kx; npc.z = kz; }
      else { npc.kvx = 0; npc.kvz = 0; }
      const dec = Math.exp(-7 * dt);
      npc.kvx *= dec; npc.kvz *= dec;
    }

    const u = npc.mesh.userData;
    const groundY = npc.sewer ? SFY + 0.02 : snapNpcGround(npc);
    npc.y = groundY;

    if (npc.asleep) {
      // Camp sleepers stay down until somebody walks right up to them.
      if (npc.permaSleep && distToPlayer < 1.9) {
        npc.permaSleep = false;
        npc.sleepTimer = 0.01;
        if (npc.wakeBarks) npc.barks = npc.wakeBarks;
        pushFeed(`${npc.name} WAKES UP...`, 'border-l-slate-400');
      }
      npc.sleepTimer -= dt;
      npc.mesh.position.set(npc.x, groundY + 0.06, npc.z);
      npc.mesh.rotation.order = 'YXZ';
      npc.mesh.rotation.y = smoothFacing(npc, dt);
      npc.mesh.rotation.x = -Math.PI / 2;
      npc.mesh.rotation.z = 0;
      u.legL.rotation.x = -0.08;
      u.legR.rotation.x = 0.06;
      if (u.kneeL) u.kneeL.rotation.x = -0.12;
      if (u.kneeR) u.kneeR.rotation.x = -0.16;
      u.armL.rotation.x = -0.15;
      u.armR.rotation.x = 0.15;
      if (u.elbowL) u.elbowL.rotation.x = 0.15;
      if (u.elbowR) u.elbowR.rotation.x = 0.15;
      if (npc.isKnockedElder && u.head) {
        u.head.rotation.y = Math.sin(elapsed * 11.0 + npc.id) * 0.52;
        u.head.rotation.z = Math.cos(elapsed * 7.0 + npc.id) * 0.15;
      }
      if (npc.sleepZGroup) {
        npc.sleepZGroup.position.set(npc.x, groundY + 0.60 + Math.sin(elapsed * 2.4 + npc.id) * 0.14, npc.z);
        npc.sleepZGroup.lookAt(camera.position);
      }
      if (npc.sleepTimer <= 0) {
        npc.asleep = false;
        npc.isKnockedElder = false;
        npc.hostile = false;
        npc.npcTarget = null;
        npc.alertState = 'patrol';
        npc.hp = npc.maxHp;
        npc.mesh.rotation.x = 0;
        npc.mesh.position.y = groundY;
        if (u.hip && u._baseHipY !== undefined) u.hip.position.y = u._baseHipY;
        if (u.torso) { u.torso.rotation.set(0, 0, 0); }
        if (u.kneeL) u.kneeL.rotation.x = 0;
        if (u.kneeR) u.kneeR.rotation.x = 0;
        if (u.elbowL) u.elbowL.rotation.x = 0;
        if (u.elbowR) u.elbowR.rotation.x = 0;
        if (u.head) { u.head.rotation.set(0, 0, 0); }
        if (npc.sleepZGroup) {
          worldRoot.remove(npc.sleepZGroup);
          freeGeo(npc.sleepZGroup);
          npc.sleepZGroup = null;
        }
      }
      continue;
    }

    if (u.hip && u._baseHipY === undefined) u._baseHipY = u.hip.position.y;
    npc.mesh.rotation.x = 0;
    if (npc.pawnOwner) {
      npc.mesh.position.set(npc.homeX, groundY, npc.homeZ);
      npc.mesh.rotation.y = npc.yaw;
      if (u.hip) u.hip.position.y = u._baseHipY;
      u.legL.rotation.x = u.legR.rotation.x = 0;
      if (u.kneeL && u.kneeR) u.kneeL.rotation.x = u.kneeR.rotation.x = 0;
      u.armL.rotation.x = u.armR.rotation.x = .08;
      if (u.elbowL && u.elbowR) u.elbowL.rotation.x = u.elbowR.rotation.x = .12;
      continue;
    }
    if (npc.attackCooldown > 0) npc.attackCooldown -= dt;
    if (npc.punchTimer > 0) npc.punchTimer -= dt;
    if(npc.relayLock>0)npc.relayLock-=dt;
    if (npc.role==='maya' && npc.commit && !targets.some(t=>t.id===npc.commit.id && t.weapon && t.weapon!=='fists')) npc.commit=null;
    if(npc.commit){
      if(npc.stunTimer>0 || npc.asleep)npc.commit=null;
      else if(npc.punchTimer<=npc.punchDuration*.46)landStrike(npc,targets.find(t=>t.id===npc.commit.id));
    }
    if (npc.snatchTimer > 0) npc.snatchTimer -= dt;
    if (npc.waveTimer > 0) npc.waveTimer -= dt;
    if (npc.chatCooldown > 0) npc.chatCooldown -= dt;
    if (npc.brawlCooldown > 0) npc.brawlCooldown -= dt;

    if (npc.stunTimer > 0) {
      npc.stunTimer -= dt;
      const flinch = Math.sin(Math.min(1, npc.stunTimer / 0.45) * Math.PI);
      npc.mesh.rotation.z = Math.sin(elapsed * 26) * 0.14 * flinch;
      u.torso.rotation.x = -0.32 * flinch;
      u.torso.rotation.y = Math.sin(elapsed * 18) * 0.22 * flinch;
      u.armL.rotation.x = 1.15 * flinch;
      u.armL.rotation.z = 0.42 * flinch;
      u.armR.rotation.x = 1.25 * flinch;
      u.armR.rotation.z = -0.42 * flinch;
      if (u.elbowL) u.elbowL.rotation.x = 1.35 * flinch;
      if (u.elbowR) u.elbowR.rotation.x = 1.45 * flinch;
      u.legL.rotation.x = 0.22 * flinch;
      u.legR.rotation.x = -0.18 * flinch;
      if (u.kneeL) u.kneeL.rotation.x = -0.35 * flinch;
      if (u.kneeR) u.kneeR.rotation.x = -0.35 * flinch;
      if (u.head) {
        u.head.rotation.x = -0.36 * flinch;
        u.head.rotation.z = 0.18 * flinch;
      }
      npc.mesh.position.set(npc.x, groundY, npc.z);
      continue;
    }
    npc.mesh.rotation.z = 0;

    if (npc.role==='maya') {
      guardStep(npc,targets,dt,elapsed,traceSolid);
      npc.mesh.position.set(npc.x,npc.y,npc.z);
      npc.mesh.rotation.y=smoothFacing(npc,dt);
      syncKinematicCapsule(npc,.28,.59,npc.y+.87);
      continue;
    }
    if(npc.role==='sentry') {
      const sight=distToPlayer<32 && Math.abs(tgt.y-npc.y)<5 &&
        !traceSolid(npc.x,npc.y+1.52,npc.z,tgt.x,tgt.y+1.24,tgt.z).nearestBox;
      if(sight)npc.yaw=Math.atan2(tgt.x-npc.x,tgt.z-npc.z);
      else npc.yaw=npc.homeYaw+.55*Math.sin(elapsed*.75+i);
      const armed=sight && !tgt.inCar && !meteorDrop.active && tgt.weapon && tgt.weapon!=='fists';
      if(armed && npc.alertState==='patrol') {
        npc.alertState='warning';
        npc.attackCooldown=2.5;
        if(tgt.local && elapsed-lastSecurityWarning>3) {
          lastSecurityWarning=elapsed;
          pushFeed('REDROCK SECURITY — HOLSTER YOUR WEAPON','border-l-amber-400');
        }
      }
      if(!armed && !npc.hostile)npc.alertState='patrol';
      if(sight && (armed || npc.hostile) && npc.attackCooldown<=0) {
        npc.attackCooldown=1.65;
        if(tgt.local)hooks.applyPlayerDamage(7,npc.name);
        else hooks.mpHitPlayer(tgt.id,7,npc.name);
        spawnParticles(npc.x+Math.sin(npc.yaw)*.74,npc.y+1.32,npc.z+Math.cos(npc.yaw)*.74,0xffca61,4,1.3);
      }
      u.sentry.rotation.x=.015*Math.sin(3*elapsed+i);
      npc.mesh.position.set(npc.x,npc.y,npc.z);
      npc.mesh.rotation.y=smoothFacing(npc,dt);
      syncKinematicCapsule(npc,.3,.62,npc.y+.92);
      checkVehicleStrike(npc.x,npc.y,npc.z,.3,npc,dt,(speed,yaw)=>damageNpcBase(npc,Math.round(speed*6.5),yaw));
      continue;
    }
    if (npc.phoneTimer > 0) {
      npc.phoneTimer -= dt;
      npc.moving = false;
      npc.chatTarget = null;
      npc.npcTarget = null;
      npc.yaw = Math.atan2(tgt.x - npc.x, tgt.z - npc.z);
      u.armR.rotation.order = 'YXZ';
      u.armR.rotation.x = -(-2.32 + Math.sin(elapsed * 6) * 0.04);
      u.armR.rotation.y = 0;
      u.armR.rotation.z = -0.18;
      if (u.elbowR) u.elbowR.rotation.x = 1.95;
      u.armL.rotation.order = 'YXZ';
      u.armL.rotation.x = -(-0.55 + Math.sin(elapsed * 8.5) * 0.18);
      u.armL.rotation.y = 0;
      u.armL.rotation.z = 0.22;
      if (u.elbowL) u.elbowL.rotation.x = 0.85;
      u.legL.rotation.x = 0.06; u.legR.rotation.x = -0.06;
      if (u.kneeL) u.kneeL.rotation.x = -0.12;
      if (u.kneeR) u.kneeR.rotation.x = -0.04;
      u.torso.rotation.set(0.06, Math.sin(elapsed * 2.2) * 0.06, 0);
      if (u.head) {
        u.head.rotation.x = Math.sin(elapsed * 7.5) * 0.08;
        u.head.rotation.y = 0;
        u.head.rotation.z = 0.14;
      }
      if (npc.phoneTimer <= 0 && !npc.calledCops) {
        npc.calledCops = true;
        crime(0.7);
        sfx.playAt('alarm', npcPosition(npc, 1.5), 0.31, 1.35);
        pushFeed(`${npc.name} REPORTED YOU — POLICE DISPATCHED!`, 'border-l-sky-500');
      }
      npc.mesh.position.set(npc.x, groundY, npc.z);
      npc.mesh.rotation.y = smoothFacing(npc, dt);
      continue;
    }

    if (npc.aggro === 'clan' && !meteorDrop.active) {
      const clan = CLAN_DEFS[npc.clanId];
      const playerInMyTurf = clan && clan.inTurf(tgt.x, tgt.z);
      const detectRadius = tgt.crouching ? 11.5 : 23.0;
      if (playerInMyTurf && distSqToPlayer < detectRadius * detectRadius && Math.abs(tgt.y - groundY) < 4.5) {
        if (npc.alertState !== 'chasing') {
          npc.alertState = 'chasing';
          npc.hostile = true;
          npc.npcTarget = null;
          npc.chatTarget = null;
          if (tgt.local) pushFeed(`${npc.line.replace(/"/g, '')}`, 'border-l-rose-500');
        }
        npc.searchX = tgt.x;
        npc.searchZ = tgt.z;
        npc.searchTimer = 7.5;
      } else if (playerInMyTurf && distSqToPlayer < 44.0 * 44.0 && npc.alertState === 'patrol') {
        npc.alertState = 'searching';
        npc.searchX = tgt.x + (Math.random() - 0.5) * 14;
        npc.searchZ = tgt.z + (Math.random() - 0.5) * 14;
        npc.searchTimer = 6.0;
      } else if (npc.searchTimer > 0) {
        npc.searchTimer -= dt;
        if (npc.searchTimer <= 0) {
          npc.alertState = 'patrol';
          npc.hostile = false;
        }
      }
      if (tgt.local) {
        if (npc.alertState === 'chasing') {
          currentClanAlert = `⚠ ${clan.name} HUNTING YOU! CROUCH [C] OR ESCAPE THEIR TURF`;
        } else if (npc.alertState === 'searching' && !currentClanAlert.startsWith('⚠')) {
          currentClanAlert = `👁 ${clan.name} SEARCHING THE AREA...`;
        }
      }
    }

    if (npc.aggro === 'thug' && !meteorDrop.active && !npc.hostile && !tgt.inCar
      && distSqToPlayer < (tgt.crouching ? 64 : 256) && Math.abs(tgt.y - groundY) < 3) {
      npc.hostile = true;
      npc.npcTarget = null;
      npc.chatTarget = null;
      npc.alertState = 'chasing';
      if (tgt.local) pushFeed(`${npc.name}: ${npc.line.replace(/"/g, '')}`, 'border-l-rose-500');
    }

    // Rival clan / thug street skirmishes when not aggroed on player
    if (!npc.hostile && !meteorDrop.active && (npc.clanId || npc.aggro === 'thug')) {
      if (npc.npcTarget) {
        const foe = npc.npcTarget;
        if (!foe.spawned || foe.asleep || foe.hostile || Math.hypot(foe.x - npc.x, foe.z - npc.z) > 22) {
          npc.npcTarget = null;
          npc.brawlCooldown = 14 + Math.random() * 12;
        }
      } else if (npc.brawlCooldown <= 0 && !npc.chatTarget) {
        for (const j of activeRoster) {
          if (j === i) continue;
          const o = npcs[j];
          if (!o.spawned || o.asleep || o.hostile || o.npcTarget || o.brawlCooldown > 0) continue;
          const isRivalClan = npc.clanId && o.clanId && npc.clanId !== o.clanId;
          const isThugClash = (npc.aggro === 'thug' && o.clanId) || (o.aggro === 'thug' && npc.clanId);
          if (!isRivalClan && !isThugClash) continue;
          const rdx = o.x - npc.x, rdz = o.z - npc.z;
          if (rdx * rdx + rdz * rdz < 9.5 * 9.5 && Math.abs((o.y || 0.18) - groundY) < 2.5) {
            npc.npcTarget = o;
            o.npcTarget = npc;
            npc.chatTarget = null;
            o.chatTarget = null;
            if (distToPlayer < 26) {
              pushFeed(`${npc.name} AND ${o.name} THREW HANDS IN THE STREET!`, 'border-l-amber-400');
            }
            break;
          }
        }
      }
    }

    let moveSpeed = 0;
    let moveYaw = npc.yaw;
    let isInCombat = false;
    let combatSway = 0;

    if (npc.aggro === 'crackhead') {
      npc.begTimer -= dt;
      if (npc.fleeTimer > 0) {
        npc.fleeTimer -= dt;
        npc.yaw = Math.atan2(npc.x - tgt.x, npc.z - tgt.z);
        moveYaw = npc.yaw;
        moveSpeed = 5.4;
      } else if (distToPlayer < 13 && Math.abs(tgt.y - groundY) < 3) {
        npc.yaw = Math.atan2(tgt.x - npc.x, tgt.z - npc.z) + Math.sin(elapsed * 9 + npc.id) * 0.35;
        moveYaw = npc.yaw;
        if (distToPlayer > 1.5) {
          moveSpeed = 3.1;
        } else if (npc.snatchTimer <= 0) {
          npc.snatchTimer = 14;
          if (tgt.local && gameState.cash > 0) {
            const stolen = Math.min(gameState.cash, 4 + Math.floor(Math.random() * 14));
            gameState.cash -= stolen;
            npc.wallet = (npc.wallet || 0) + stolen;
            npc.fleeTimer = 6;
            sfx.pickup(npcPosition(npc));
            pushFeed(`${npc.name} SNATCHED $${stolen} AND RAN! (KNOCK HIM OUT TO GET IT BACK)`, 'border-l-rose-500');
            hooks.updateHUD();
          } else if (tgt.local && npc.begTimer <= 0) {
            npc.begTimer = 9;
            pushFeed(`${npc.name}: "Spare anything? Anything at all, man?"`, 'border-l-amber-400');
          }
        }
      } else {
        npc.turnTimer -= dt;
        if (npc.turnTimer <= 0) {
          npc.yaw += (Math.random() - 0.5) * 2.6;
          npc.turnTimer = 0.5 + Math.random() * 1.1;
        }
        moveYaw = npc.yaw;
        moveSpeed = 1.7;
        if (npc.begTimer <= 0) {
          npc.begTimer = 12 + Math.random() * 10;
          if (distToPlayer < 24) pushFeed(`${npc.name} IS MUTTERING TO HIMSELF DOWN HERE...`, 'border-l-slate-400');
        }
      }
    } else if (npc.fleeTimer > 0 && !npc.hostile) {
      npc.fleeTimer -= dt;
      npc.chatTarget = null;
      npc.npcTarget = null;
      npc.yaw = Math.atan2(npc.x - tgt.x, npc.z - tgt.z);
      moveYaw = npc.yaw;
      moveSpeed = 5.6;
    } else if (((npc.hostile || npc.alertState === 'chasing') && !meteorDrop.active) || npc.npcTarget) {
      isInCombat = true;
      npc.chatTarget = null;
      const fightingPlayer = (npc.hostile || npc.alertState === 'chasing') && !meteorDrop.active;
      const foe = fightingPlayer ? tgt : npc.npcTarget;
      const dx = foe.x - npc.x, dz = foe.z - npc.z;
      const d = Math.hypot(dx, dz) || 0.001;
      const foeY = fightingPlayer ? tgt.y : (foe.y || 0.18);
      npc.yaw = Math.atan2(dx, dz);
      if (!npc.wasInCombat) {
        npc.combatReadyTimer = 0.45;
        npc.waveTimer = 0;
      }
      npc.combatReadyTimer = Math.max(0, npc.combatReadyTimer - dt);

      npc.combatStrafeTimer -= dt;
      if (npc.combatStrafeTimer <= 0) {
        npc.combatStrafeDir *= -1;
        npc.combatStrafeTimer = 1.1 + Math.random() * 1.8;
      }

      if (fightingPlayer && (d > 48 || Math.abs(foeY - groundY) > 6.5)) {
        npc.hostile = false;
        npc.alertState = 'patrol';
        isInCombat = false;
      } else {
        const optDist = fightingPlayer ? 1.55 : 1.38;
        if (npc.combatReadyTimer > 0) {
          moveSpeed = 0;
        } else if (npc.punchTimer > 0) {
          const pProg = 1 - npc.punchTimer / Math.max(0.1, npc.punchDuration);
          if (pProg > 0.18 && pProg < 0.48 && d > 0.95) {
            moveYaw = npc.yaw;
            moveSpeed = 2.6;
          }
        } else if (d > optDist + 0.45) {
          moveYaw = npc.yaw + npc.combatStrafeDir * 0.22;
          moveSpeed = npc.aggro === 'clan' ? 5.1 : 4.5;
        } else if (d < optDist - 0.35) {
          moveYaw = npc.yaw + Math.PI;
          moveSpeed = 1.65;
          combatSway = -1;
        } else {
          // Circle / footwork strafe at striking range instead of standing rigid
          moveYaw = npc.yaw + (Math.PI * 0.5) * npc.combatStrafeDir;
          moveSpeed = 1.55;
          combatSway = npc.combatStrafeDir;
        }

        if (npc.combatReadyTimer <= 0 && d <= optDist + 0.42 && npc.attackCooldown <= 0 && (!fightingPlayer || (!tgt.inCar && committed<2 && clearReach(npc,tgt)))) {
          const canKick = npc.age !== 'elder' && npc.age !== 'child';
          const roll = Math.random();
          if (roll < 0.32) {
            npc.punchType = 'jab';
            npc.punchSide = npc.stanceSide > 0 ? 1 : 0;
            npc.punchDuration = 0.30;
            npc.attackCooldown = 0.72 + Math.random() * 0.25;
          } else if (roll < 0.62) {
            npc.punchType = 'cross';
            npc.punchSide = npc.stanceSide > 0 ? 0 : 1;
            npc.punchDuration = 0.38;
            npc.attackCooldown = 0.95 + Math.random() * 0.3;
          } else if (roll < 0.82) {
            npc.punchType = 'hook';
            npc.punchSide = (npc.punchSide + 1) % 2;
            npc.punchDuration = 0.42;
            npc.attackCooldown = 1.05 + Math.random() * 0.3;
          } else if (roll < 0.92 || !canKick) {
            npc.punchType = 'uppercut';
            npc.punchSide = npc.stanceSide > 0 ? 0 : 1;
            npc.punchDuration = 0.44;
            npc.attackCooldown = 1.12 + Math.random() * 0.28;
          } else {
            npc.punchType = 'kick';
            npc.punchSide = npc.stanceSide > 0 ? 0 : 1;
            npc.punchDuration = 0.48;
            npc.attackCooldown = 1.25 + Math.random() * 0.35;
          }
          npc.punchTimer = npc.punchDuration;
          sfx.swing(npcPosition(npc, 1.3));

          const typeMult = npc.punchType === 'jab' ? 0.75
            : npc.punchType === 'kick' ? 1.25
            : npc.punchType === 'uppercut' ? 1.2
            : 1.0;
          const baseDmg = (npc.aggro === 'clan' ? 11 : npc.aggro === 'thug' ? 9 : 8) * typeMult
            * (npc.age === 'elder' ? 0.5 : npc.age === 'child' ? 0.3 : npc.age === 'teen' ? 0.8 : 1);

          if (fightingPlayer) {
            committed++;
            npc.punchDuration+=.115; npc.punchTimer=npc.punchDuration;
            npc.commit={amount:baseDmg,id:tgt.id,yaw:npc.yaw};
          } else if (foe) {
            // NPC-vs-NPC brawl exchange
            const brawlDmg = Math.max(4, Math.round(baseDmg * 0.85));
            foe.hp = Math.max(0, (foe.hp || 60) - brawlDmg);
            foe.stunTimer = 0.28;
            foe.kvx = (foe.kvx || 0) + Math.sin(npc.yaw) * 3.2;
            foe.kvz = (foe.kvz || 0) + Math.cos(npc.yaw) * 3.2;
            if (distToPlayer < 25) {
              sfx.hit(npcPosition(foe));
              spawnParticles(foe.x, (foe.y || 0.18) + 1.0, foe.z, 0xef4444, 4, 3);
            }
            if (foe.hp <= 0) {
              foe.asleep = true;
              foe.npcTarget = null;
              foe.sleepTimer = 16.0;
              foe.stunTimer = 0;
              removeRapierEntity(foe);
              npc.npcTarget = null;
              npc.brawlCooldown = 18.0;
              if (distToPlayer < 28) {
                pushFeed(`${npc.name} KNOCKED OUT ${foe.name}!`, 'border-l-amber-400');
              }
            }
          }
        }
      }
    } else if (npc.alertState === 'searching') {
      const dx = npc.searchX - npc.x, dz = npc.searchZ - npc.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 2.56) {
        npc.yaw = Math.atan2(dx, dz);
        moveYaw = npc.yaw;
        moveSpeed = 3.2;
      } else {
        npc.yaw += Math.sin(elapsed * 3.5 + npc.id) * 1.8 * dt;
      }
    } else if (npc.chatTarget) {
      const o = npc.chatTarget;
      const cdx = o.x - npc.x, cdz = o.z - npc.z;
      const cd = Math.hypot(cdx, cdz);
      npc.chatTimer -= dt;
      if (o.role === 'jogger' || !o.spawned || o.asleep || o.hostile || o.npcTarget || o.phoneTimer > 0 || o.fleeTimer > 0 || cd > 8.5 || npc.chatTimer <= 0) {
        npc.chatTarget = null;
        npc.chatCooldown = 8 + Math.random() * 8;
        if (o.chatTarget === npc) {
          o.chatTarget = null;
          o.chatCooldown = 8 + Math.random() * 8;
        }
      } else {
        npc.yaw = Math.atan2(cdx, cdz);
        if (cd > 1.65) {
          moveYaw = npc.yaw;
          moveSpeed = 1.45;
        }
      }
    } else if (npc.role === 'jogger' && npc.jogRoute?.length > 1) {
      npc.jogAvoidTimer = Math.max(0, (npc.jogAvoidTimer || 0) - dt);
      npc.yaw = npc.jogAvoidTimer > 0 ? npc.jogAvoidYaw : jogHeading(npc);
      moveYaw = npc.yaw;
      moveSpeed = npc.jogSpeed;
    } else if (npc.pauseTimer > 0) {
      npc.pauseTimer -= dt;
      moveSpeed = 0;
    } else if (npc.role === 'shopper') {
      npc.turnTimer -= dt;
      if (npc.turnTimer <= 0) {
        const dx = npc.x - npc.homeX, dz = npc.z - npc.homeZ;
        if (dx * dx + dz * dz > (npc.homeRadius || 3.2) ** 2) {
          npc.yaw = Math.atan2(npc.homeX - npc.x, npc.homeZ - npc.z);
        } else if (Math.random() < 0.35) {
          npc.pauseTimer = 2.0 + Math.random() * 3.0;
          npc.idleStyle = Math.floor(Math.random() * 5);
        } else {
          npc.yaw += (Math.random() - 0.5) * Math.PI * 1.2;
        }
        npc.turnTimer = 2.5 + Math.random() * 3.5;
      }
      if (npc.pauseTimer <= 0) {
        moveYaw = npc.yaw;
        moveSpeed = 0.85;
      }
    } else if (npc.role === 'patrol' || npc.role === 'clan') {
      npc.turnTimer -= dt;
      if (npc.turnTimer <= 0) {
        const hdx = npc.x - npc.homeX, hdz = npc.z - npc.homeZ;
        if (npc.role === 'clan' && hdx * hdx + hdz * hdz > 484) {
          npc.yaw = Math.atan2(npc.homeX - npc.x, npc.homeZ - npc.z);
        } else if (Math.random() < 0.26) {
          npc.pauseTimer = 2.2 + Math.random() * 3.2;
          npc.idleStyle = Math.floor(Math.random() * 5);
        } else {
          npc.yaw += (Math.random() > 0.5 ? 1 : -1) * (Math.PI * (0.35 + Math.random() * 0.4));
        }
        npc.turnTimer = 3.2 + Math.random() * 4.2;
      }
      if (npc.pauseTimer <= 0) {
        moveYaw = npc.yaw;
        moveSpeed = 2.15;
      }
    } else {
      // Stationary, worker, and resident roles micro-patrol their post/home instead of standing frozen
      npc.turnTimer -= dt;
      const postRad = npc.homeRadius || (npc.role === 'worker' ? 1.8 : 2.5);
      const pdx = npc.postGoalX - npc.x, pdz = npc.postGoalZ - npc.z;
      const distGoal = Math.hypot(pdx, pdz);
      if (npc.turnTimer <= 0) {
        if (Math.random() < 0.45) {
          const ang = Math.random() * Math.PI * 2;
          const rad = npc.surfVendor ? 0 : 0.5 + Math.random() * postRad;
          npc.postGoalX = npc.homeX + Math.cos(ang) * rad;
          npc.postGoalZ = npc.homeZ + Math.sin(ang) * rad;
        } else {
          // Turn subtly toward nearby player or street activity
          if (distToPlayer < 9.0) {
            npc.yaw = Math.atan2(tgt.x - npc.x, tgt.z - npc.z) + (Math.random() - 0.5) * 0.5;
          } else {
            npc.yaw += (Math.random() - 0.5) * 1.4;
          }
        }
        npc.turnTimer = 3.5 + Math.random() * 4.5;
      }
      if (distGoal > 0.35) {
        npc.yaw = Math.atan2(pdx, pdz);
        moveYaw = npc.yaw;
        moveSpeed = 0.85;
      }
    }

    npc.wasInCombat = isInCombat;
    if (npc.age === 'elder') moveSpeed *= 0.6;
    else if (npc.age === 'child') moveSpeed *= 1.1;
    npc.moving = moveSpeed > 0.05;

    if (npc.moving) {
      const nx = npc.x + Math.sin(moveYaw) * moveSpeed * dt;
      const nz = npc.z + Math.cos(moveYaw) * moveSpeed * dt;
      if (npcMoveBlocked(npc, nx, nz, i)) {
        if (isInCombat) {
          npc.combatStrafeDir *= -1;
        } else {
          if (npc.role === 'jogger') {
            npc.jogAvoidYaw = npc.yaw + Math.PI * 0.5;
            npc.jogAvoidTimer = 0.65;
          }
          npc.yaw += Math.PI * 0.65;
          npc.postGoalX = npc.homeX;
          npc.postGoalZ = npc.homeZ;
        }
      } else {
        npc.x = nx;
        npc.z = nz;
      }

      // Passing pedestrians wave/nod to each other without stopping
      if (!isInCombat && npc.role !== 'jogger' && !npc.chatTarget && npc.waveTimer <= 0 && npc.chatCooldown <= 0 && Math.random() < dt * 0.45) {
        for (const j of activeRoster) {
          if (j === i) continue;
          const o = npcs[j];
          if (!o.spawned || o.asleep || o.hostile || o.npcTarget || o.waveTimer > 0) continue;
          const wdx = o.x - npc.x, wdz = o.z - npc.z;
          const wd2 = wdx * wdx + wdz * wdz;
          if (wd2 > 1.8 * 1.8 && wd2 < 4.2 * 4.2 && Math.abs((o.y || 0.18) - groundY) < 1.8) {
            npc.waveTimer = 1.05;
            npc.waveYaw = Math.atan2(wdx, wdz);
            o.waveTimer = 1.05;
            o.waveYaw = Math.atan2(-wdx, -wdz);
            npc.chatCooldown = 7 + Math.random() * 6;
            break;
          }
        }
      }

      // Walking NPCs can also stop to strike up a conversation with nearby pedestrians
      if (!isInCombat && npc.role !== 'jogger' && !npc.chatTarget && npc.chatCooldown <= 0 && npc.fleeTimer <= 0 && Math.random() < dt * 0.35) {
        for (const j of activeRoster) {
          if (j === i) continue;
          const o = npcs[j];
          if (o.role === 'jogger' || !o.spawned || o.asleep || o.hostile || o.npcTarget || o.phoneTimer > 0 || o.fleeTimer > 0 || o.chatTarget || o.chatCooldown > 0) continue;
          if (o.age === 'child' && npc.age !== 'child') continue;
          const cdx = o.x - npc.x, cdz = o.z - npc.z;
          if (cdx * cdx + cdz * cdz < 5.2 * 5.2 && Math.abs((o.y || 0.18) - groundY) < 1.8) {
            const dur = 6.5 + Math.random() * 5.0;
            npc.chatTarget = o;
            o.chatTarget = npc;
            npc.chatTimer = dur;
            o.chatTimer = dur;
            npc.chatSpeaker = true;
            o.chatSpeaker = false;
            npc.chatTurnTimer = 2.6 + Math.random() * 1.0;
            o.chatTurnTimer = npc.chatTurnTimer;
            npc.chatGesture = 1.4;
            o.chatGesture = 0;
            npc.chatLine = NPC_CHAT_LINES[(Math.random() * NPC_CHAT_LINES.length) | 0];
            o.chatLine = NPC_CHAT_REPLIES[(Math.random() * NPC_CHAT_REPLIES.length) | 0];
            if (distToPlayer < 16) {
              pushFeed(`${npc.name}: ${npc.chatLine}`, 'border-l-slate-300');
            }
            break;
          }
        }
      }

      npc.walkCycle += dt * (moveSpeed > 3.5 ? 12.8 : 7.6);
      const isSprint = moveSpeed > 3.5;
      const amp = isSprint ? 0.82 : 0.54;
      const sw = Math.sin(npc.walkCycle) * amp;
      const cosSw = Math.cos(npc.walkCycle);

      if (u.hip && u._baseHipY !== undefined) {
        u.hip.position.y = u._baseHipY + Math.abs(cosSw) * (isSprint ? 0.045 : 0.022);
        u.hip.rotation.z = sw * 0.06;
      }

      if (isInCombat && combatSway !== 0) {
        // Athletic side-shuffle / backpedal footwork while facing opponent
        const shuf = Math.sin(npc.walkCycle * 1.15) * 0.34;
        u.legL.rotation.x = -(-0.22 + shuf * 0.5);
        u.legR.rotation.x = -(0.22 - shuf * 0.5);
        u.legL.rotation.z = Math.max(0, shuf * 0.45);
        u.legR.rotation.z = Math.min(0, -shuf * 0.45);
        if (u.kneeL) u.kneeL.rotation.x = -(0.28 + Math.max(0, -shuf * 0.3));
        if (u.kneeR) u.kneeR.rotation.x = -(0.28 + Math.max(0, shuf * 0.3));
      } else {
        u.legL.rotation.x = -(sw);
        u.legR.rotation.x = -(-sw);
        u.legL.rotation.z = 0;
        u.legR.rotation.z = 0;
        if (u.kneeL) u.kneeL.rotation.x = -(Math.max(0, -sw * 0.62) + (isSprint ? 0.14 : 0.05));
        if (u.kneeR) u.kneeR.rotation.x = -(Math.max(0, sw * 0.62) + (isSprint ? 0.14 : 0.05));
      }

      if (npc.punchTimer <= 0) {
        if (isInCombat) {
          const sgn = npc.stanceSide || 1;
          poseNpcGuard(u, sgn, elapsed * 6.8 + npc.id);
          u.torso.rotation.x = 0.14;
          u.torso.rotation.y = -0.34 * sgn + Math.sin(elapsed * 4.5 + npc.id) * 0.08;
          u.torso.rotation.z = Math.sin(elapsed * 5.0 + npc.id) * 0.06;
          if (u.head) {
            u.head.rotation.x = 0.08;
            u.head.rotation.y = 0.18 * sgn;
            u.head.rotation.z = -u.torso.rotation.z * 0.7;
          }
        } else {
          u.armL.rotation.order = 'YXZ';
          u.armR.rotation.order = 'YXZ';
          u.armL.rotation.x = -(-sw * 0.78);
          u.armR.rotation.x = -(sw * 0.78);
          u.armL.rotation.y = 0;
          u.armR.rotation.y = 0;
          u.armL.rotation.z = 0.06;
          u.armR.rotation.z = -0.06;
          if (u.elbowL) u.elbowL.rotation.x = isSprint ? 1.25 : 0.20 + Math.max(0, sw) * 0.28;
          if (u.elbowR) u.elbowR.rotation.x = isSprint ? 1.25 : 0.20 + Math.max(0, -sw) * 0.28;
          u.torso.rotation.x = isSprint ? 0.12 : 0.03;
          u.torso.rotation.y = sw * 0.16;
          u.torso.rotation.z = -sw * 0.04;
          if (u.head) {
            u.head.rotation.x = isSprint ? -0.06 : 0.02;
            u.head.rotation.y = -sw * 0.08 + Math.sin(elapsed * 0.9 + npc.id) * 0.12;
            u.head.rotation.z = 0;
          }
          if (npc.waveTimer > 0) {
            const wProg = Math.sin((1 - npc.waveTimer / 1.05) * Math.PI);
            u.armR.rotation.x = 2.25 * wProg;
            u.armR.rotation.z = -0.45 * wProg + Math.sin(elapsed * 16) * 0.22 * wProg;
            if (u.elbowR) u.elbowR.rotation.x = 0.85 * wProg;
            if (u.head) {
              let lookDiff = Math.atan2(Math.sin(npc.waveYaw - npc.yaw), Math.cos(npc.waveYaw - npc.yaw));
              u.head.rotation.y = Math.max(-0.65, Math.min(0.65, lookDiff)) * wProg;
            }
          }
        }
      }
    } else {
      u.legL.rotation.z = 0;
      u.legR.rotation.z = 0;
      if (npc.punchTimer <= 0) {
        if (isInCombat) {
          // Live rhythmic boxer/martial guard stance (never frozen)
          const sgn = npc.stanceSide || 1;
          const bounce = Math.abs(Math.sin(elapsed * 6.8 + npc.id));
          const weave = Math.sin(elapsed * 3.8 + npc.id * 1.4);
          if (u.hip && u._baseHipY !== undefined) {
            u.hip.position.y = u._baseHipY - 0.045 + bounce * 0.032;
            u.hip.rotation.z = weave * 0.04;
          }
          u.legL.rotation.x = 0.24 * sgn;
          u.legR.rotation.x = -0.24 * sgn;
          if (u.kneeL) u.kneeL.rotation.x = -(0.26 + (1 - bounce) * 0.08);
          if (u.kneeR) u.kneeR.rotation.x = -(0.28 + (1 - bounce) * 0.08);

          poseNpcGuard(u, sgn, elapsed * 6.8 + npc.id);
          u.torso.rotation.x = 0.15;
          u.torso.rotation.y = -0.38 * sgn + weave * 0.12;
          u.torso.rotation.z = weave * 0.09;
          if (u.head) {
            u.head.rotation.x = 0.10;
            u.head.rotation.y = 0.20 * sgn - weave * 0.08;
            u.head.rotation.z = -weave * 0.07;
          }
        } else {
          // Multi-style expressive idle poses + active NPC-to-NPC interactions
          const br = Math.sin(elapsed * 1.7 + npc.id * 1.3);
          const sway = Math.sin(elapsed * 0.65 + npc.id * 2.1);
          npc.idleTimer -= dt;
          if (npc.idleTimer <= 0) {
            npc.idleStyle = (npc.idleStyle + 1 + Math.floor(Math.random() * 2)) % 5;
            npc.idleTimer = 4.0 + Math.random() * 4.5;
          }

          if (u.hip && u._baseHipY !== undefined) {
            u.hip.position.y = u._baseHipY - Math.abs(sway) * 0.015;
            u.hip.rotation.z = sway * 0.045;
          }
          // Subtle natural weight shift between left and right legs
          const shiftRight = sway > 0;
          u.legL.rotation.x = -(shiftRight ? -0.05 : 0.02);
          u.legR.rotation.x = -(shiftRight ? 0.02 : -0.05);
          if (u.kneeL) u.kneeL.rotation.x = -(shiftRight ? 0.11 : 0.02);
          if (u.kneeR) u.kneeR.rotation.x = -(shiftRight ? 0.02 : 0.11);

          u.armL.rotation.order = 'YXZ';
          u.armR.rotation.order = 'YXZ';
          u.armL.rotation.y = 0;
          u.armR.rotation.y = 0;
          u.torso.rotation.x = 0.02 + br * 0.015;
          u.torso.rotation.y = Math.sin(elapsed * 0.85 + npc.id) * 0.07;
          u.torso.rotation.z = -sway * 0.035;
          if (u.head) {
            u.head.rotation.x = Math.sin(elapsed * 0.7 + npc.id) * 0.06;
            u.head.rotation.y = Math.sin(elapsed * 0.52 + npc.id * 1.7) * 0.34;
            u.head.rotation.z = sway * 0.04;
          }

          const style = npc.idleStyle;
          if (style === 1) {
            // Checking phone / scrolling
            u.armR.rotation.x = -(-1.15 + Math.sin(elapsed * 2.2 + npc.id) * 0.05);
            u.armR.rotation.y = -0.28;
            u.armR.rotation.z = -0.15;
            if (u.elbowR) u.elbowR.rotation.x = 1.45;
            u.armL.rotation.x = -(-0.65 + Math.sin(elapsed * 5.0 + npc.id) * 0.12);
            u.armL.rotation.y = 0.32;
            u.armL.rotation.z = 0.18;
            if (u.elbowL) u.elbowL.rotation.x = 1.15;
            if (u.head) {
              u.head.rotation.x = 0.28 + Math.sin(elapsed * 1.4 + npc.id) * 0.05;
              u.head.rotation.y = Math.sin(elapsed * 0.4 + npc.id) * 0.12;
            }
          } else if (style === 2) {
            // Arms crossed / observant stance
            u.armL.rotation.x = 0.82;
            u.armL.rotation.y = 0.55;
            u.armL.rotation.z = 0.28;
            if (u.elbowL) u.elbowL.rotation.x = 1.55;
            u.armR.rotation.x = 0.88;
            u.armR.rotation.y = -0.58;
            u.armR.rotation.z = -0.28;
            if (u.elbowR) u.elbowR.rotation.x = 1.62;
            u.torso.rotation.x = -0.03;
          } else if (style === 3) {
            // Shoulder stretch / hand-on-hip look around
            const stretchWave = Math.max(0, Math.sin(elapsed * 1.5 + npc.id));
            u.armR.rotation.x = -(-0.35 - stretchWave * 1.95);
            u.armR.rotation.z = -0.25 - stretchWave * 0.25;
            if (u.elbowR) u.elbowR.rotation.x = -(-0.45 - stretchWave * 0.85);
            u.armL.rotation.x = -0.18;
            u.armL.rotation.z = 0.34;
            if (u.elbowL) u.elbowL.rotation.x = 0.95;
            if (u.head) u.head.rotation.y = Math.sin(elapsed * 0.9 + npc.id) * 0.45;
          } else if (style === 4 && (npc.role === 'worker' || npc.role === 'stationary' || npc.role === 'shopper')) {
            // Tending counter / inspecting wares
            const work = Math.sin(elapsed * 3.6 + npc.id);
            u.armR.rotation.x = -(-0.85 + work * 0.22);
            u.armR.rotation.y = -0.2 + Math.cos(elapsed * 2.8 + npc.id) * 0.25;
            u.armR.rotation.z = -0.14;
            if (u.elbowR) u.elbowR.rotation.x = -(-0.95 + work * 0.2);
            u.armL.rotation.x = -(-0.55 - work * 0.15);
            u.armL.rotation.z = 0.16;
            if (u.elbowL) u.elbowL.rotation.x = 0.75;
            u.torso.rotation.x = 0.10;
            if (u.head) u.head.rotation.x = 0.20;
          } else {
            // Relaxed breathing & expressive weight shift
            u.armL.rotation.x = -(br * 0.07);
            u.armR.rotation.x = -(-br * 0.07);
            u.armL.rotation.z = 0.09 + Math.max(0, sway) * 0.05;
            u.armR.rotation.z = -0.09 - Math.max(0, -sway) * 0.05;
            if (u.elbowL) u.elbowL.rotation.x = -(-0.18 - br * 0.05);
            if (u.elbowR) u.elbowR.rotation.x = -(-0.18 + br * 0.05);
          }

          if (npc.waveTimer > 0) {
            const wProg = Math.sin((1 - npc.waveTimer / 1.05) * Math.PI);
            u.armR.rotation.x = 2.35 * wProg;
            u.armR.rotation.y = 0;
            u.armR.rotation.z = -0.45 * wProg + Math.sin(elapsed * 16) * 0.24 * wProg;
            if (u.elbowR) u.elbowR.rotation.x = 0.75 * wProg;
          }

          // React to nearby street brawls
          let brawlNear = null;
          for (const j of activeRoster) {
            if (j === i) continue;
            const o = npcs[j];
            if (!o.spawned || o.asleep || (!o.hostile && !o.npcTarget)) continue;
            const bdx = o.x - npc.x, bdz = o.z - npc.z;
            if (bdx * bdx + bdz * bdz < 11.0 * 11.0 && Math.abs((o.y || 0.18) - groundY) < 2.2) {
              brawlNear = o;
              break;
            }
          }
          if (brawlNear && !npc.chatTarget) {
            npc.yaw = Math.atan2(brawlNear.x - npc.x, brawlNear.z - npc.z);
            if (npc.temperament === 'fighter') {
              const pump = Math.abs(Math.sin(elapsed * 6.5 + npc.id));
              u.armR.rotation.x = -(-2.1 - pump * 0.35);
              u.armR.rotation.z = -0.25;
              if (u.elbowR) u.elbowR.rotation.x = 0.65;
            } else {
              u.armL.rotation.x = 1.25;
              u.armR.rotation.x = 1.25;
              u.armL.rotation.z = 0.35;
              u.armR.rotation.z = -0.35;
              if (u.elbowL) u.elbowL.rotation.x = 1.1;
              if (u.elbowR) u.elbowR.rotation.x = 1.1;
              u.torso.rotation.x = -0.12;
            }
            if (u.head) u.head.rotation.y = 0;
          }

          // Multi-turn NPC-to-NPC conversation system
          npc.chatTimer -= dt;
          if (npc.chatTarget) {
            const o = npc.chatTarget;
            if (o.role === 'jogger' || !o.spawned || o.asleep || o.hostile || o.npcTarget || o.phoneTimer > 0 || o.fleeTimer > 0) {
              npc.chatTarget = null;
              npc.chatCooldown = 10 + Math.random() * 8;
            } else if (npc.chatTimer <= 0) {
              // End conversation naturally with a wave and cooldown
              npc.chatTarget = null;
              npc.waveTimer = 0.95;
              npc.waveYaw = Math.atan2(o.x - npc.x, o.z - npc.z);
              npc.chatCooldown = 14 + Math.random() * 12;
              if (o.chatTarget === npc) {
                o.chatTarget = null;
                o.waveTimer = 0.95;
                o.waveYaw = Math.atan2(npc.x - o.x, npc.z - o.z);
                o.chatCooldown = 14 + Math.random() * 12;
              }
            } else {
              npc.yaw = Math.atan2(o.x - npc.x, o.z - npc.z);
              npc.chatTurnTimer -= dt;
              if (npc.chatTurnTimer <= 0 && npc.id < o.id) {
                npc.chatSpeaker = !npc.chatSpeaker;
                o.chatSpeaker = !npc.chatSpeaker;
                const nextTurn = 2.4 + Math.random() * 1.3;
                npc.chatTurnTimer = nextTurn;
                o.chatTurnTimer = nextTurn;
                if (npc.chatSpeaker) {
                  npc.chatGesture = 1.6;
                  if (distToPlayer < 16 && Math.random() < 0.55) {
                    const line = NPC_CHAT_LINES[(Math.random() * NPC_CHAT_LINES.length) | 0];
                    pushFeed(`${npc.name}: ${line}`, 'border-l-slate-300');
                  }
                } else {
                  o.chatGesture = 1.6;
                  if (distToPlayer < 16 && Math.random() < 0.55) {
                    const reply = NPC_CHAT_REPLIES[(Math.random() * NPC_CHAT_REPLIES.length) | 0];
                    pushFeed(`${o.name}: ${reply}`, 'border-l-slate-300');
                  }
                }
              }

              if (u.head) {
                u.head.rotation.y = Math.sin(elapsed * 1.8 + npc.id) * 0.08;
                u.head.rotation.x = npc.chatSpeaker
                  ? Math.sin(elapsed * 5.2 + npc.id) * 0.08
                  : Math.max(0, Math.sin(elapsed * 4.4 + npc.id)) * 0.14;
              }

              if (npc.chatSpeaker) {
                const g = Math.sin(elapsed * 5.5 + npc.id) * 0.5 + 0.5;
                const g2 = Math.cos(elapsed * 4.2 + npc.id) * 0.5 + 0.5;
                u.armR.rotation.x = -(-0.85 - g * 0.55);
                u.armR.rotation.y = -0.25 + g2 * 0.35;
                u.armR.rotation.z = -0.28;
                if (u.elbowR) u.elbowR.rotation.x = -(-0.85 - g * 0.35);
                u.armL.rotation.x = -(-0.55 - g2 * 0.35);
                u.armL.rotation.y = 0.25;
                u.armL.rotation.z = 0.24;
                if (u.elbowL) u.elbowL.rotation.x = 0.75;
                u.torso.rotation.x = 0.06;
                u.torso.rotation.y = Math.sin(elapsed * 2.8 + npc.id) * 0.12;
              } else {
                // Attentive listener pose
                u.armL.rotation.x = 0.22;
                u.armL.rotation.z = 0.12;
                if (u.elbowL) u.elbowL.rotation.x = 0.35;
                u.armR.rotation.x = 0.25;
                u.armR.rotation.z = -0.12;
                if (u.elbowR) u.elbowR.rotation.x = 0.38;
                u.torso.rotation.x = 0.03;
              }
            }
          } else if (npc.chatCooldown <= 0) {
            let partner = null, bestD = 6.2 * 6.2;
            for (const j of activeRoster) {
              if (j === i) continue;
              const o = npcs[j];
              if (o.role === 'jogger' || !o.spawned || o.asleep || o.hostile || o.npcTarget || o.phoneTimer > 0 || o.fleeTimer > 0 || o.chatTarget || o.chatCooldown > 0) continue;
              if (o.age === 'child' && npc.age !== 'child') continue;
              const ddx = o.x - npc.x, ddz = o.z - npc.z;
              const dd2 = ddx * ddx + ddz * ddz;
              if (dd2 < bestD && Math.abs((o.y || 0.18) - groundY) < 1.8) { bestD = dd2; partner = o; }
            }
            if (partner) {
              const dur = 6.5 + Math.random() * 5.0;
              npc.chatTarget = partner;
              partner.chatTarget = npc;
              npc.chatTimer = dur;
              partner.chatTimer = dur;
              npc.chatSpeaker = true;
              partner.chatSpeaker = false;
              npc.chatTurnTimer = 2.6 + Math.random() * 1.0;
              partner.chatTurnTimer = npc.chatTurnTimer;
              npc.chatGesture = 1.6;
              partner.chatGesture = 0;
              npc.chatLine = NPC_CHAT_LINES[(Math.random() * NPC_CHAT_LINES.length) | 0];
              partner.chatLine = NPC_CHAT_REPLIES[(Math.random() * NPC_CHAT_REPLIES.length) | 0];
              if (distToPlayer < 16) {
                pushFeed(`${npc.name}: ${npc.chatLine}`, 'border-l-slate-300');
              }
            } else {
              npc.chatCooldown = 4 + Math.random() * 5;
            }
          }
        }
      }
    }

    if (npc.punchTimer > 0) {
      // 3-phase combat strike envelope: wind-up -> explosive strike -> guard recovery
      const dur = Math.max(0.1, npc.punchDuration || 0.38);
      const pProg = Math.min(1, Math.max(0, 1 - npc.punchTimer / dur));
      let strike = 0;
      if (pProg < 0.22) {
        strike = -0.32 * (pProg / 0.22); // coil / telegraph back
      } else if (pProg < 0.52) {
        strike = Math.sin(((pProg - 0.22) / 0.30) * (Math.PI * 0.5)); // snap forward
      } else {
        strike = Math.cos(((pProg - 0.52) / 0.48) * (Math.PI * 0.5)); // retract to guard
      }

      const isRight = npc.punchSide === 0;
      const atkArm = isRight ? u.armR : u.armL;
      const offArm = isRight ? u.armL : u.armR;
      const atkElbow = isRight ? u.elbowR : u.elbowL;
      const offElbow = isRight ? u.elbowL : u.elbowR;
      const sideSgn = isRight ? -1 : 1;

      poseNpcGuard(u, npc.stanceSide, elapsed * 6.8 + npc.id);
      atkArm.rotation.order = 'YXZ';
      offArm.rotation.order = 'YXZ';

      if (npc.punchType === 'kick') {
        const atkLeg = isRight ? u.legR : u.legL;
        const plantLeg = isRight ? u.legL : u.legR;
        const atkKnee = isRight ? u.kneeR : u.kneeL;
        const plantKnee = isRight ? u.kneeL : u.kneeR;
        atkLeg.rotation.x = 1.35 * Math.max(0, strike);
        if (atkKnee) atkKnee.rotation.x = pProg < 0.32 ? 1.15 * Math.abs(strike) : 0.18 * Math.max(0, strike);
        plantLeg.rotation.x = 0.18 * Math.max(0, strike);
        if (plantKnee) plantKnee.rotation.x = 0.24 * Math.max(0, strike);
        u.torso.rotation.x = -0.26 * Math.max(0, strike);
        u.torso.rotation.y += 0.35 * sideSgn * strike;
        atkArm.rotation.x = 0.45 * Math.max(0, strike);
        atkArm.rotation.z = -0.45 * sideSgn * Math.max(0, strike);
        offArm.rotation.x = 1.45;
        offArm.rotation.z = 0.32 * sideSgn;
      } else if (npc.punchType === 'hook') {
        atkArm.rotation.x = 0.95 + 0.18 * strike;
        atkArm.rotation.y = -0.45 * sideSgn * strike;
        atkArm.rotation.z = 0.45 * sideSgn * strike;
        if (atkElbow) atkElbow.rotation.x = 1.45;
        offArm.rotation.x = 0.65;
        offArm.rotation.z = 0.34 * sideSgn;
        if (offElbow) offElbow.rotation.x = 1.9;
        u.torso.rotation.x = 0.18;
        u.torso.rotation.y = -0.30 * sideSgn * strike;
        if (u.head) u.head.rotation.y = 0.32 * sideSgn * strike;
      } else if (npc.punchType === 'uppercut') {
        const dip = pProg < 0.28 ? (pProg / 0.28) : Math.max(0, 1 - (pProg - 0.28) / 0.4);
        if (u.kneeL) u.kneeL.rotation.x = -(0.35 + dip * 0.32);
        if (u.kneeR) u.kneeR.rotation.x = -(0.35 + dip * 0.32);
        atkArm.rotation.x = 0.55 + 1.55 * Math.max(0, strike);
        atkArm.rotation.y = -0.22 * sideSgn * strike;
        atkArm.rotation.z = 0.18 * sideSgn * strike;
        if (atkElbow) atkElbow.rotation.x = 1.55 - 0.35 * Math.max(0, strike);
        offArm.rotation.x = 0.65;
        offArm.rotation.z = 0.34 * sideSgn;
        if (offElbow) offElbow.rotation.x = 1.9;
        u.torso.rotation.x = 0.22 - 0.28 * Math.max(0, strike);
        u.torso.rotation.y = -0.44 * sideSgn * strike;
      } else {
        // Crisp jab or straight cross with full shoulder extension & guard tuck
        const reach = npc.punchType === 'cross' ? 1.62 : 1.48;
        atkArm.rotation.x = 0.8 + (reach - 0.8) * strike;
        atkArm.rotation.y = -0.18 * sideSgn * strike;
        atkArm.rotation.z = 0.14 * sideSgn * strike;
        if (atkElbow) atkElbow.rotation.x = 1.55 - 1.38 * Math.max(0, strike);
        offArm.rotation.x = 0.65;
        offArm.rotation.z = 0.34 * sideSgn;
        if (offElbow) offElbow.rotation.x = 1.9;
        u.torso.rotation.x = 0.18 * Math.max(0, strike);
        u.torso.rotation.y = (npc.punchType === 'cross' ? -0.52 : -0.32) * sideSgn * strike;
        if (u.head) {
          u.head.rotation.y = 0.24 * sideSgn * strike;
          u.head.rotation.z = -0.12 * sideSgn * strike;
        }
      }
    }

    if (npc.crackhead) {
      const j = Math.sin(elapsed * 23 + npc.id) * Math.cos(elapsed * 17.3 + npc.id * 2);
      if (u.head) {
        u.head.rotation.y = j * 0.42;
        u.head.rotation.z = Math.sin(elapsed * 13.7 + npc.id) * 0.16;
      }
      u.torso.rotation.z = j * 0.09;
      if (npc.punchTimer <= 0) {
        u.armL.rotation.x += Math.sin(elapsed * 19 + npc.id) * 0.30;
        u.armR.rotation.z += Math.cos(elapsed * 21 + npc.id) * 0.24;
      }
      npc.mesh.rotation.z = j * 0.05;
    }

    npc.mesh.position.set(npc.x, npc.y, npc.z);
    npc.mesh.rotation.y = smoothFacing(npc, dt);

    const npcH = npc.height || (npc.age === 'child' ? 1.24 : 1.75);
    const npcR = 0.28;
    const npcHH = Math.max(0.2, npcH * 0.5 - npcR);
    syncKinematicCapsule(npc, npcR, npcHH, npc.y + npcHH + npcR);
    checkVehicleStrike(npc.x, npc.y, npc.z, npcR, npc, dt, (spd, impactYaw, isLocalDriver) => {
      damageNpcBase(npc, Math.round(spd * 6.5), impactYaw);
      if (isLocalDriver) crime(0.35);
    });
  }

  // Building a character rig (clothing/shoe geometry) is the single most expensive thing this loop does.
  // Always allow one per frame, but only take a second if the first was cheap, so two heavy rigs
  // can never land in the same frame and produce a visible hitch.
  const _spawnT0 = performance.now();
  for (let k = 0; k < 2 && npcSpawnQueue.length; k++) {
    if (k > 0 && performance.now() - _spawnT0 > 3) break;
    if (liveNpcs + k >= MAX_LIVE_NPCS) break;               // keeps crowded districts from building 100+ rigs
    const npc = npcSpawnQueue.shift();
    npc.queued = false;
    if (npc._removed || npc.spawned) continue;
    const { dist } = nearestTo(npc.x, npc.z, targets);
    if (npc.sewer) {
      if (!under() || dist > SEWER_DESPAWN) continue;
    } else if (dist > DESPAWN_DIST) continue;
    npc.y = npc.sewer
      ? SFY + 0.02
      : rapierGroundY(npc.x, npc.z, terrainH(npc.x, npc.z) + 1.5, () => computeSupportFloor(npc.x, npc.z, terrainH(npc.x, npc.z) + 3.0, 0.4));
    if (!Number.isFinite(npc.y)) npc.y = 0.18;
    npc.mesh = preparedRigs.get(npc) || buildNpcMeshRaw(npc.shirt, npc.pants, npc.bandana, npc);
    preparedRigs.delete(npc);
    npc.mesh._viewRadius = 8; // Includes accessories and animated limbs.
    npc.mesh.position.set(npc.x, npc.y, npc.z);
    npc.visYaw = npc.yaw + Math.PI;
    npc.mesh.rotation.y = npc.visYaw;
    worldRoot.add(npc.mesh);
    npc.spawned = true;
    if (npc.asleep && !npc.sleepZGroup) {
      const zzz = buildSleepZzzGroup();
      zzz.position.set(npc.x, npc.y + 0.67, npc.z);
      worldRoot.add(zzz);
      npc.sleepZGroup = zzz;
    }
  }
  activeClanAlertText = currentClanAlert;

  updateWildlife(dt, elapsed);
}

function despawnNpc(npc) {
  npc.flight=null;
  npc.commit=null;
  removeRapierEntity(npc);
  if (npc.mesh) {
    worldRoot.remove(npc.mesh);
    freeGeo(npc.mesh);
    npc.mesh = null;
    npc._lodMeshes = null;
    npc._lodShadow = null;
  }
  if (npc.sleepZGroup) {
    worldRoot.remove(npc.sleepZGroup);
    freeGeo(npc.sleepZGroup);
    npc.sleepZGroup = null;
  }
  npc.spawned = false;
  npc.asleep = false;
  npc.isKnockedElder = false;
  npc.hostile = false;
  npc.wasInCombat = false;
  npc.combatReadyTimer = 0;
  npc.alertState = 'patrol';
  npc.hp = npc.maxHp;
  npc.chatTarget = null;
  npc.npcTarget = null;
  npc.phoneTimer = 0;
  npc.pauseTimer = 0;
  npc.waveTimer = 0;
}
function snapNpcGround(npc) {
  const refY = Number.isFinite(npc.y) ? npc.y : terrainH(npc.x, npc.z);
  return rapierGroundY(
    npc.x,
    npc.z,
    refY,
    () => computeSupportFloor(npc.x, npc.z, (refY || 1) + 0.9, 0.4),
    npc._rapierCol || null
  );
}
function npcMoveBlocked(npc, nx, nz, selfIdx) {
  if (npc.sewer) return !sewerOK(nx, nz, 0.32);
  return npcBlocked(nx, nz, selfIdx, activeRoster);
}

export function npcHpFor(def, clan) {
  if (def.aggro === 'crackhead') return 55;
  const base = clan ? 120 : 100;
  return def.age === 'child' ? 40 : def.age === 'elder' ? 70 : def.age === 'teen' ? 85 : base;
}

export function npcTemperamentFor(def, clan) {
  if (clan || def.aggro === 'fighter' || def.aggro === 'thug') return 'fighter';
  if (def.aggro === 'crackhead') return 'flee';
  const r = hash01((def.x || 0) * 3.13 + (def.z || 0) * 7.71 + String(def.name || '').length * 1.37);
  if (r < 0.34) return 'fighter';
  if (r < 0.68) return 'flee';
  return 'callcops';
}

const NPC_CHAT_LINES = [
  '"Nice weather we\'re having, huh?"',
  '"Did you try the hotdog cart by the plaza?"',
  '"I heard the Reserve Bank vault is open today."',
  '"Watch your step near the fountain, it gets busy."',
  '"You catch the game last night?"',
  '"They say the harbor syndicate is getting restless."',
  '"Lovely day for a stroll."',
  '"I could really use an ice-cold soda right now."',
  '"Downtown is no place to wander after dark."',
  '"My knees are not what they used to be."'
];

const NPC_CHAT_REPLIES = [
  '"Tell me about it! Always something going on around here."',
  '"Yeah, I was just thinking the exact same thing."',
  '"For real? Keep your head on a swivel out here."',
  '"Haha, no kidding! Have a good one."',
  '"Honestly, I just hope traffic clears up before evening."',
  '"Right? Best to stay out of trouble in this part of town."'
];

let _wallSubset = null;
let _wallSubsetLen = -1;
function npcWallBoxes() {
  if (_wallSubset && _wallSubsetLen === worldBoxes.length) return _wallSubset;
  const out = [];
  for (let i = 0; i < worldBoxes.length; i++) {
    const wb = worldBoxes[i];
    if (wb.maxY > 0.45 && wb.minY < 1.8) out.push(wb);
  }
  _wallSubset = out;
  _wallSubsetLen = worldBoxes.length;
  return out;
}

function npcWallCandidates(x, z, radius = 0.4) {
  return querySolidBoxes(x - radius, x + radius, z - radius, z + radius);
}

export function npcBlocked(nx, nz, selfIdx = -1, roster = null) {
  if (kingpinFactory && Math.abs(nx - kingpinFactory.at[0]) < kingpinFactory.w / 2 &&
      Math.abs(nz - kingpinFactory.at[1]) < kingpinFactory.d / 2) return true;
  const B = WORLD_BOUNDS;
  if (B && Number.isFinite(B.minX) && B.maxX > B.minX) {
    if (nx < B.minX + 1 || nx > B.maxX - 1 || nz < B.minZ + 1 || nz > B.maxZ - 1) return true;
  } else if (Math.abs(nx) > 136 || nz < -172 || nz > 202) {
    return true;
  }
  const walls = npcWallCandidates(nx, nz, 0.4);
  for (let b = 0; b < walls.length; b++) {
    const wb = walls[b];
    if (wb.maxY <= 0.45 || wb.minY >= 1.8) continue;
    if (nx + 0.4 > wb.minX && nx - 0.4 < wb.maxX && nz + 0.4 > wb.minZ && nz - 0.4 < wb.maxZ) return true;
  }
  for (let k = 0, len = (roster || npcs).length; k < len; k++) {
    const j = roster ? roster[k] : k;
    if (j === selfIdx) continue;
    const other = npcs[j];
    if (!other.spawned || other.asleep) continue;
    const dx = nx - other.x, dz = nz - other.z;
    if (dx * dx + dz * dz < 0.5184) return true;
  }
  return false;
}

// Pedestrians for the districts added by the world revamp. Each one strolls the streets of its own grid.
export function makeRegionResidents() {
  const L = [];
  const shirts = [0x2563eb, 0x16a34a, 0x7c3aed, 0xdc2626, 0x0891b2, 0xf59e0b, 0xe11d48];
  const pants = [0x1e293b, 0x0f172a, 0x57534e, 0x334155];
  const regions = [
    // name, ns street x-lines, z centres (mid-block), lines
    { n: 'EASTGATE', xs: [212, 296, 380, 464], zs: [-164, -248, -332, -416, -500], say: ['"Eastgate has the best strip malls east of the freeway."', '"The highway past the last block takes you inland to Redrock."', '"Careful crossing Route 40 - trucks never slow down."'] },
    { n: 'WEST LOS AURA', xs: [-338, -286], zs: [456, 520, 584, 648, 712], say: ['"Westside is quiet since the towers went up."', '"The park by the school is lovely this time of year."'] },
    { n: 'NORTH LOS AURA', xs: [-312, -228, -144, 188, 272, 356], zs: [880, 964], say: ['"We moved up here for the hills."', '"You can see the Aura sign from my porch."'] },
    { n: 'PORT WORKER', xs: [506, 590, 674], zs: [480, 564, 648, 732, 816], say: ['"Container yard is that way. Hard hat required."', '"Another shift, another thousand crates."'] },
    { n: 'TOKYO SOUTH', xs: [2190, 2250, 2310, 2370, 2430, 2490], zs: [836, 896, 956], say: ['"Konnichiwa! Welcome to Tokyo."', '"The konbini has everything you need."'] },
    { n: 'SUNNYVALE WEST', xs: [-600,-516,-450,-390,-312,-252,-192], zs: [48,0,-48,-96,-144,-192,-243,-336,-387,-480], say: ['"You can see the whole skyline from Laurel Park."', '"The market stalls open early on Grand Avenue."', '"Watch your step around those tree roots."'] },
    { n: 'TOKYO NORTH', xs: [2190, 2250, 2310, 2370, 2430, 2490], zs: [324, 384, 444], say: ['"The trains here are never late."', '"Mt. Aurafuji looks beautiful today."'] }
  ];
  let idx = 0;
  for (const R of regions) {
    for (let i = 0; i < R.xs.length; i++) {
      for (let j = 0; j < R.zs.length; j++) {
        if (R.n !== 'EASTGATE' && (i + j) % 3 === 1) continue;
        L.push({
          name: `${R.n} LOCAL ${++idx}`, age: idx % 6 === 0 ? 'senior' : 'adult', aggro: 'passive', role: 'patrol',
          x: R.xs[i] + 8.3, z: R.zs[j] + (R.n.includes('LOS AURA') || R.n === 'PORT WORKER' ? LOS_AURA_DZ : 0), yaw: hash01(idx * 2.7 + 0.4) * 6.283,
          shirt: shirts[idx % shirts.length], pants: pants[idx % pants.length], line: R.say[idx % R.say.length]
        });
      }
    }
  }
  const joggingLoops = [
    ...[212, 296, 380].flatMap(x => [-206, -374, -542].map(z =>
      [[x + 8.3, z + 8.3], [x + 75.7, z + 8.3], [x + 75.7, z + 75.7], [x + 8.3, z + 75.7]])),
    [[-111.7, -159.7], [-80.3, -159.7], [-80.3, -128.3], [-111.7, -128.3]],
    [[-63.7, -351.7], [-32.3, -351.7], [-32.3, -320.3], [-63.7, -320.3]],
    [[-329.7, 432.3], [-294.3, 432.3], [-294.3, 487.7], [-329.7, 487.7]].map(([x,z])=>[x,z+LOS_AURA_DZ])
  ];
  for (const loop of joggingLoops) {
    for (let runner = 0; runner < 2; runner++) {
      const route = loop;
      const start = runner * 2;
      L.push({
        name: `JOGGER ${++idx}`, age: 'adult', aggro: 'passive', role: 'jogger',
        x: route[start][0], z: route[start][1], jogRoute: route, jogWaypoint: (start + 1) % route.length,
        yaw: Math.atan2(route[(start + 1) % route.length][0] - route[start][0], route[(start + 1) % route.length][1] - route[start][1]),
        shirt: shirts[idx % shirts.length], pants: pants[idx % pants.length],
        topStyle: 'tshirt', bottomStyle: 'shorts', build: 'athletic',
        line: '"Getting my miles in. Beautiful day for a run!"'
      });
    }
  }
  for (const [sites, name, lines] of [
    [villages, 'AKARI', ['"Follow the lanterns down to the village."', '"You can see the glow of Mount Akari after dark."', '"The road north leads back to Kyoto."']],
    [hamlets, 'RIDGE', ['"We built these houses on the gentlest part of the ridge."', '"The valley fills with mist after it rains."']]
  ]) {
    for (const [x,z,y] of sites) for (const dx of [-36,18,42]) {
      idx++;
      L.push({
        name: name+' LOCAL '+idx, role:'patrol', aggro:'passive', age:idx%4?'adult':'senior',
        x:x+dx, z:z+(dx<0?-3.6:3.6), y:y+.1, homeRadius:18, yaw:idx%2?1.57:-1.57,
        shirt:shirts[idx%shirts.length], pants:pants[idx%pants.length], line:lines[idx%lines.length]
      });
    }
  }
  for(let j=0;j<6;j++) for(const i of [1,5]){
    const x=2700+i*24+(j%2)*4,z=1230+j*22;
    L.push({name:'RICE FARMER '+(++idx),role:'worker',age:'adult',aggro:'passive',
      x:x+11.5,z,y:27.1,yaw:j%2?0:Math.PI,homeRadius:7,
      shirt:shirts[idx%shirts.length],pants:0x36464c,hat:'cap',
      line:j%2?'"The lower fields are nearly ready for harvest."':'"We flood the rows with water from the mountains."'});
  }
  for (const [x,z] of [[791,-1200],[812,-1200],[680,-1261],[748,-1330]]) {
    L.push({name:'AIR BASE CREW '+(++idx),x,z,role:'worker',aggro:'passive',homeRadius:9,
      yaw:0,shirt:0x59634b,pants:0x363e30,hat:'cap',line:'"Keep the runway clear."'});
  }
  return L;
}

export function makeSunnyvaleResidents() {
  const L = [];
  const blocksX = [-96, -48, 0, 48, 96];
  const blocksZ = [];
  for (let bz = -192; bz >= -528; bz -= 48) blocksZ.push(bz);
  const special = new Set(['0,0', '0,-96', '-48,-48', '48,48']);
  const shirts = [0x2563eb, 0x16a34a, 0x7c3aed, 0xdc2626, 0x0891b2, 0xf59e0b];
  const pants = [0x1e293b, 0x0f172a, 0x57534e];
  const firstNames = ['ADA', 'BRUNO', 'CARA', 'DREW', 'ELLA', 'FINN', 'GAIL', 'HUGO'];
  const lines = [
    '"Lovely neighborhood, isn\'t it?"',
    '"Watch out for the bears in the forest south of town."',
    '"The new supermarket is just down the block."',
    '"You should visit the park pool sometime!"',
    '"Quiet street. Please keep the noise down."',
    '"I just moved into Sunnyvale. Great mountain air down here."'
  ];
  let n = 0;
  for (const bx of blocksX) {
    for (const bz of blocksZ) {
      if (special.has(`${bx},${bz}`)) continue;
      const occupied = (n + bx) % 3 === 0;
      n++;
      if (!occupied) continue;
      const idx = L.length;
      L.push({
        name: `RESIDENT ${firstNames[idx % firstNames.length]} ${Math.abs(bz) + Math.abs(bx)}`,
        age: idx % 4 === 0 ? 'senior' : idx % 5 === 0 ? 'teen' : 'adult',
        aggro: 'passive',
        role: 'patrol',
        x: bx + 15.6,
        z: bz + 2,
        yaw: hash01(idx * 3.3 + 1.7) * 6.283,
        shirt: shirts[idx % shirts.length],
        pants: pants[idx % pants.length],
        line: lines[idx % lines.length]
      });
    }
  }
  return L;
}

export function makeExtraRoster() {
  const L = [];
  const add = (name, age, aggro, x, z, shirt, pants, line, role = 'patrol') =>
    L.push({ name, age, aggro, role, x, z, yaw: Math.random() * 6.28, shirt, pants, line });
  add('KID MIA', 'child', 'passive', -9, 7, 0xf472b6, 0x1d4ed8, '"Wanna see my frog? His name is Sir Hops-a-lot!"');
  add('KID OLLIE', 'child', 'passive', 8, -9, 0xfacc15, 0x166534, '"Race you to the fountain!"');
  add('KID ZOE', 'child', 'passive', 11, 6, 0xa78bfa, 0x0f172a, '"My mom says don\'t talk to strangers... hi!"');
  add('KID FELIX', 'child', 'passive', -24, 135, 0x22c55e, 0x78350f, '"I saw a bear! ...maybe it was a big dog."');
  add('KID RUBY', 'child', 'passive', 72, 138, 0xfb7185, 0x0ea5e9, '"I built a sandcastle with a moat!"');
  add('TEEN SKYLER', 'teen', 'passive', -6, -11, 0x14b8a6, 0x1e293b, '"This plaza has the best skate lines, no cap."');
  add('TEEN DEX', 'teen', 'fighter', 12, -3, 0x6366f1, 0x0f172a, '"Touch my board and see what happens."');
  add('TEEN JADE', 'teen', 'passive', -12, -4, 0xf97316, 0x1e3a8a, '"Do you know where the arcade is? Me neither."');
  add('TEEN KAI', 'teen', 'passive', 72, 150, 0xeab308, 0x0369a1, '"Surf is up! Well... waist-high wading is up."');
  add('TEEN NOVA', 'teen', 'passive', -96, 126, 0xe11d48, 0x1e293b, '"Fresh powder! Slippery though."');
  add('GRANDPA WALT', 'elder', 'fighter', -14, 4, 0x92400e, 0x44403c, '"Back in my day, hotdogs cost a nickel!"');
  add('GRANDMA ROSE', 'elder', 'passive', 6, 12, 0xc084fc, 0x57534e, '"Be a dear and watch your pockets, sweetheart."');
  add('OLD MAN BEN', 'elder', 'fighter', -24, -34, 0x475569, 0x1c1917, '"I\'ve outrun better thieves than you."');
  add('GRANNY MAE', 'elder', 'passive', 24, -58, 0xf9a8d4, 0x44403c, '"Is it Tuesday? It feels like Tuesday."');
  add('RANGER OAKS', 'elder', 'fighter', -22, 128, 0x166534, 0x3f3f46, '"Stay on the trail and leave the mushrooms alone."');
  add('SUNBATHER GUS', 'elder', 'passive', 56, 140, 0xef4444, 0x0ea5e9, '"Don\'t block my sun, young one."');
  add('CITIZEN PAT', 'adult', 'passive', -72, -30, 0x0891b2, 0x1e293b, '"Nice day for a stroll, isn\'t it?"');
  add('CITIZEN LUIS', 'adult', 'passive', 24, -60, 0x65a30d, 0x0f172a, '"Lunch break. Finally."');
  add('TOURIST DANA', 'adult', 'passive', -2, 14, 0xf43f5e, 0xfef3c7, '"Is this the famous Aura Tower?"');
  add('SKIER ANDERS', 'adult', 'passive', -96, 150, 0x2563eb, 0x0f172a, '"Perfect snow today. Careful on the ice pond!"');
  add('LIFEGUARD CHAD', 'adult', 'fighter', 72, 128, 0xdc2626, 0xfacc15, '"No running on the sand. Okay, a little."');
  add('MUGGER SNAKE', 'adult', 'thug', -24, -30, 0x3f3f46, 0x111827, '"Nice wallet. It\'s mine now."');
  add('MUGGER RIZZO', 'adult', 'thug', 72, -118, 0x7f1d1d, 0x1c1917, '"Empty your pockets, pal."');
  add('PICKPOCKET VIC', 'teen', 'thug', 24, 20, 0x0f766e, 0x111827, '"Hey, what\'s that behind you?"');
  add('POACHER GRIMM', 'adult', 'thug', -24, 172, 0x713f12, 0x1c1917, '"This is my forest. Leave your cash."');
  add('BEACH BULLY BRAD', 'adult', 'thug', 72, 166, 0xea580c, 0x0369a1, '"Sand tax is due, tourist."');
  add('SKI BANDIT ROCK', 'adult', 'thug', -96, 172, 0x1e3a8a, 0xe2e8f0, '"Your cash, or the slope gets you."');
  return L;
}

export function makeNorthernRoster() {
  const L = [];
  let n = 0;
  const add = (name, role, aggro, x, z, shirt, pants, line, extra) => {
    n++;
    L.push(Object.assign({
      name, role, aggro, x, z: z + (x < 1650 && z >= 380 ? LOS_AURA_DZ : 0),
      yaw: hash01(900 + n * 3.7) * 6.283,
      shirt, pants, line
    }, extra || {}));
  };
  const clan = (name, x, z, line) => L.push({
    name, role: 'clan', clanId: 'harbor_syndicate', x, z: z + LOS_AURA_DZ,
    yaw: hash01(700 + L.length * 2.3) * 6.283, line
  });

  clan('SYNDICATE LOOKOUT RICO', -60, 516, '"SYNDICATE: This block pays tribute to us. You don\'t."');
  clan('SYNDICATE ENFORCER BISHOP', -12, 564, '"SYNDICATE: Wilshire belongs to the harbor. Get him!"');
  clan('SYNDICATE RUNNER TALON', 36, 612, '"SYNDICATE: Nobody runs through our concourse uninvited!"');
  clan('SYNDICATE CAPTAIN VEGA', 84, 468, '"SYNDICATE: Seal the intersection. He\'s not leaving."');
  clan('SYNDICATE SENTRY KOSS', -108, 660, '"SYNDICATE: North end is ours too, tourist."');
  clan('SYNDICATE WHEELMAN DUTCH', -145, 600, '"SYNDICATE: West bank spine is a toll road. Pay up."');

  add('WEST BANK CLERK IMOGEN', 'patrol', 'passive', -195, 480, 0x0ea5e9, 0x1e293b,
    '"The west bank towers have the best lobby views in Los Aura."');
  add('WEST BANK JOGGER PACE', 'patrol', 'passive', -195, 660, 0x22c55e, 0x0f172a,
    '"Four blocks a lap. The syndicate ignores me if I keep moving."');

  add('NORTH COURIER BREE', 'patrol', 'fighter', 124, 564, 0x2563eb, 0x0f172a,
    '"Arts District drop-off. Please don\'t rob me, I\'m on a clock."');
  add('STREET VENDOR LULA', 'patrol', 'passive', -60, 660, 0xf59e0b, 0x7f1d1d,
    '"Pretzels! Two dollars! ...Three if you look rich."');
  add('ANALYST RHYS', 'patrol', 'passive', 36, 516, 0x94a3b8, 0x1e293b,
    '"I work on the forty-second floor. I have not seen daylight in weeks."');

  add('BOARDWALK BUSKER REEF', 'patrol', 'passive', -120, 413, 0xf43f5e, 0x1e1b4b,
    '"Any request except the one about the ferris wheel. Everyone asks that."');
  add('PIER TOURIST SANDY', 'patrol', 'passive', -90, 428, 0xfef3c7, 0x0ea5e9,
    '"Is the water safe? The lifeguard just laughed at me."');
  add('SURF COACH MARLO', 'patrol', 'fighter', 60, 413, 0x0d9488, 0x0f172a,
    '"Look down and press forward to dive. Look up to surface. It\'s not complicated."');
  add('BEACH LIFEGUARD TORI', 'patrol', 'fighter', 100, 428, 0xdc2626, 0xfacc15,
    '"Watch your oxygen bar out there. I am not swimming after you twice."');
  add('SANDCASTLE KID NEMO', 'patrol', 'passive', 0, 394, 0x38bdf8, 0xf59e0b,
    '"My moat has a working drawbridge. It is made of sand."', { age: 'child' });
  add('BOARDWALK THUG SLICK', 'patrol', 'thug', -160, 428, 0x3f3f46, 0x111827,
    '"Nice boardwalk. Be a shame if you paid a walking fee."');

  add('GROUND CREW CHIEF HOLLIS', 'stationary', 'fighter', 194, 564, 0xf97316, 0x1e293b,
    '"Curb is for drop-off only. And stay off the apron, it\'s live."');
  add('BAGGAGE HANDLER PIKE', 'patrol', 'passive', 248, 685, 0xfacc15, 0x0f172a,
    '"Twelve hours of carts. The carousel eats one bag a shift, minimum."');
  add('TSA OFFICER LANE', 'stationary', 'fighter', 216, 500, 0x1d4ed8, 0x0b1220,
    '"Bins, belts, nothing sharp. The armory is downtown, not here."');
  add('TRAVELER QUINN', 'patrol', 'passive', 216, 630, 0xa78bfa, 0x334155,
    '"My flight says DELAYED again. It has said DELAYED for six hours."');
  add('RAMP MARSHAL DEE', 'stationary', 'passive', 430, 560, 0x22c55e, 0x1e293b,
    '"Hangar one is maintenance, hangar two is cargo. Mind the tugs."');
  add('AIRPORT PICKPOCKET FINCH', 'patrol', 'thug', 200, 470, 0x0f766e, 0x111827,
    '"Just looking for my gate. Which one is your wallet at?"', { age: 'teen' });

  add('PIT CREW BOSS GUNNER', 'stationary', 'fighter', -50, 752, 0xef4444, 0x0f172a,
    '"Six gears, downshift into the corner, and stay off my pit wall."');
  add('TRACK MARSHAL FLAGG', 'patrol', 'passive', 30, 790, 0xfacc15, 0x1e293b,
    '"Infield is open. The stunt ramps are not a shortcut, they are a lawsuit."');
  add('TRACK THUG SCRATCH', 'patrol', 'thug', -100, 800, 0x7f1d1d, 0x1c1917,
    '"Paddock tax. Cash, or I take it out of your paintwork."');
  add('GRANDSTAND FAN ROWDY', 'patrol', 'passive', -20, 770, 0x2563eb, 0xf8fafc,
    '"The red GT-R is going to take the north turn wide, watch."');
  return L;
}

export function makeSewerRoster() {
  return [{
    name: 'TWITCHY PETE',
    role: 'patrol',
    aggro: 'crackhead',
    crackhead: true,
    sewer: true,
    age: 'adult',
    x: 20, z: -52,
    yaw: 1.2,
    shirt: 0x52525b,
    pants: 0x27272a,
    skin: 0xb9a58c,
    hair: 0x1c1917,
    line: '"You got anything? Anything at all? I live down here, man."'
  }];
}

export const pp = { npc: null, prog: 0, aware: 0, reach: 0, hinted: false };
export function lootFor(n, mult = 1) {
  const r = (a, b) => Math.floor(a + rnd() * (b - a));
  let c = n.age === 'child' ? r(1, 7) : n.age === 'teen' ? r(4, 26) : n.age === 'elder' ? r(18, 70) : r(12, 90);
  if (n.clanId) c = r(30, 120);
  if (n.aggro === 'thug') c = r(25, 110);
  if (n.aggro === 'crackhead') c = r(2, 18);
  if (/TELLER/.test(n.name)) c = r(120, 300);
  return Math.floor(c * mult) + (n.wallet || 0);
}
export function canPickpocket() {
  return gameState.screen === 'playing' && !gameState.inCar && !gameState.kingpinDialogueActive &&
    !gameState.weaponWheelOpen && !gameState.inventoryOpen && !gameState.mapOpen &&
    !gameState.settingsOpen && !meteorDrop.active && !player.mantle.active && !player.ragdoll &&
    !hooks.isCarryingPawnItem?.();
}

export function updatePickpocket(dt, riding) {
  const isGuest = hooks.mpIsGuest();
  if (!isGuest) {
    for (const n of npcs) {
      if (!n.picked) continue;
      n.pickCool = (n.pickCool || 0) - dt;
      if (n.pickCool <= 0) n.picked = false;
    }
  }
  let best = null, bd2 = 1.95 * 1.95;
  if (!riding && canPickpocket()) {
    for (const n of npcs) {
      if (!n.mesh?.visible || n.hostile || n.picked || n.stunTimer > 0 || n.fleeTimer > 0) continue;
      const dx = n.x - player.x, dz = n.z - player.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd2 && Math.abs(player.y - (n.y || 0.18)) < 1.6) { bd2 = d2; best = n; }
    }
  }
  if (best !== pp.npc) { pp.npc = best; pp.prog = 0; pp.aware = 0; }
  if (!best) return;
  const n = best;
  const tx = player.x - n.x, tz = player.z - n.z;
  const L = Math.hypot(tx, tz) || 1;
  const facing = n.asleep ? -1 : (Math.sin(n.yaw) * tx + Math.cos(n.yaw) * tz) / L;
  const held = !!keys['KeyG'];
  const moving = keys['KeyW'] || keys['KeyA'] || keys['KeyS'] || keys['KeyD'];
  const sprinting = (keys['ShiftLeft'] || keys['ShiftRight']) && moving;
  if (held) {
    const dur = n.asleep ? 0.5 : n.age === 'elder' ? 0.9 : n.age === 'child' ? 0.8 : n.clanId ? 1.6 : 1.2;
    pp.prog += (dt / dur) * (player.crouching ? 1.25 : 1);
    if (!n.asleep) {
      let rate = 0.2 + (player.crouching ? -0.15 : 0.25);
      if (facing > 0.25) rate += 1.1;
      if (sprinting) rate += 0.8;
      rate *= n.age === 'elder' ? 0.6
        : n.age === 'child' ? 1.4
        : (n.clanId || n.aggro === 'thug') ? 1.4
        : n.aggro === 'crackhead' ? 1.6 : 1;
      pp.aware += Math.max(0, rate) * dt;
    }
    if (pp.aware >= 1) {
      sfx.hit(npcPosition(n));
      flashEdge('rgba(244, 63, 94, 0.35)');
      if (isGuest) {
        hooks.mpWorldEvent({ t: 'npc_alert', id: n.id });
      } else {
        n.picked = true; n.pickCool = 60;
        if (n.aggro === 'fighter' || n.aggro === 'clan' || n.aggro === 'thug') {
          n.hostile = true; n.alertState = 'chasing';
        } else {
          n.fleeTimer = 8;
        }
        hooks.mpWorldEvent({ t: 'npc_alert', id: n.id });
      }
      if (n.aggro === 'fighter' || n.aggro === 'clan' || n.aggro === 'thug') {
        pushFeed(`${n.name} CAUGHT YOU! "HEY!"`, 'border-l-rose-500');
      } else {
        pushFeed(`${n.name} NOTICED AND RAN OFF!`, 'border-l-rose-500');
      }
      pp.prog = 0; pp.aware = 0;
    } else if (pp.prog >= 1) {
      const mode = hooks.mpNpcLoot(n);
      if (mode === 'pending') {
        pp.prog = 0; pp.aware = 0;
      } else {
        const cash = lootFor(n);
        gameState.cash += cash;
        let extra = '';
        if (rnd() < 0.22) { addLeftItemToBag(rnd() < 0.5 ? 'soda' : 'medkit', 1); extra = ' + ITEM'; }
        n.picked = true; n.pickCool = 120;
        sfx.pickup(npcPosition(n));
        flashEdge('rgba(52, 211, 153, 0.3)');
        pushFeed(`PICKPOCKETED ${n.name}: +$${cash}${extra}`, 'border-l-emerald-400');
        pp.prog = 0; pp.aware = 0;
        hooks.updateHUD();
      }
    }
  } else {
    pp.prog = Math.max(0, pp.prog - dt * 1.5);
    pp.aware = Math.max(0, pp.aware - dt * 0.6);
  }
  if (n.picked) pp.npc = null;
}

export function damageNpc(n, a, y) {
  if (!n) return;
  if (hooks.mpIsGuest()) {
    hooks.mpWorldEvent({ t: 'npc_hit', id: n.id, a, y });
    n.stunTimer = 0.45;
    const kf = Math.min(16, 5 + a * 0.09);
    n.kvx = (n.kvx || 0) + Math.sin(y) * kf * 0.5;
    n.kvz = (n.kvz || 0) + Math.cos(y) * kf * 0.5;
    return;
  }
  damageNpcBase(n, a, y);
  const dx = player.x - n.x, dz = player.z - n.z;
  if (dx * dx + dz * dz < 196) crime(a > 40 ? 0.45 : 0.25);
}

export const tmpV = new THREE.Vector3();
let netCopSeq = 0, netPcarSeq = 0;

hooks.dispatchBankPolice=(x,z)=>{
  for(const side of [-1,1]){
    makeCop(x+side*4,z+20);
    makeCop(x+side*20,z+9);
    makeCar(x+side*9,z+24);
  }
};

export function makeCop(x, z, m = buildCopMesh(netCopSeq)) {
  worldRoot.add(m);
  const c = { mesh: m, x, z, hp: 60, atk: 0, shoot: Math.random(), netId: 'cop' + (netCopSeq++) };
  const refY = Math.max(terrainH(x, z) || 0, player.y || 0);
  const gy = rapierGroundY(x, z, refY, () => computeSupportFloor(x, z, refY + 2.5, 0.4));
  m.position.set(x, gy, z);
  syncKinematicCapsule(c, 0.28, 0.58, gy + 0.86);
  AO.cops.push(c);
  return c;
}
export function makeCar(x, z) {
  const { group: g, lr, lb, driver } = buildCopCarMesh(netPcarSeq);
  worldRoot.add(g);
  const refY = Math.max(terrainH(x, z) || 0, player.y || 0);
  const gy = rapierGroundY(x, z, refY, () => computeSupportFloor(x, z, refY + 2.5, 1.2));
  g.position.set(x, gy + 0.02, z);
  const car = { mesh: g, driver, x, z, yaw: 0, sp: 0, hp: 220, lr, lb, stuck: 0, netId: 'pcar' + (netPcarSeq++) };
  syncKinematicHull(car, 0.96, 0.65, 2.15, gy + 0.72, 0);
  AO.cars.push(car);
  return car;
}
export function removeCop(c) {
  removeRapierEntity(c);
  worldRoot.remove(c.mesh);
  freeGeo(c.mesh);
  const i = AO.cops.indexOf(c);
  if (i !== -1) AO.cops.splice(i, 1);
}
function removeCopCar(car) {
  removeRapierEntity(car);
  worldRoot.remove(car.mesh);
  freeGeo(car.mesh);
  const i = AO.cars.indexOf(car);
  if (i !== -1) AO.cars.splice(i, 1);
}
export function clearWantedLevel() {
  if (hooks.mpIsGuest()) return;
  AO.heat = 0;
  AO.calm = 0;
  AO.spawnT = 4;
  AO.estateAlarm = null;
  for (let i = AO.cops.length - 1; i >= 0; i--) removeCop(AO.cops[i]);
  for (let i = AO.cars.length - 1; i >= 0; i--) removeCopCar(AO.cars[i]);
  const starsElement = document.getElementById('ao-stars');
  if (starsElement) starsElement.style.display = 'none';
  pushFeed('WANTED LEVEL CLEARED', 'border-l-sky-400');
}
// Pooled tracer system: one preallocated LineSegments, fixed capacity, in-place
// position updates, and a ring buffer of expiry timestamps (70 ms lifetime).
const TRACER_CAP = 64;
const tracerPositions = new Float32Array(TRACER_CAP * 6);
const tracerGeo = new THREE.BufferGeometry();
tracerGeo.setAttribute('position', new THREE.BufferAttribute(tracerPositions, 3).setUsage(THREE.DynamicDrawUsage));
export const tracerMat = new THREE.LineBasicMaterial({ color: 0xfff2a8 });
tracerMat.userData.shared = true;
const tracerMesh = new THREE.LineSegments(tracerGeo, tracerMat);
tracerMesh.frustumCulled = false;
tracerMesh.userData.persistentFX = true;
tracerMesh.userData.studioSelectable = false;
worldRoot.add(tracerMesh);
const tracerExpiry = new Float64Array(TRACER_CAP);
let tracerCursor = 0;

export function tracer(x1, y1, z1, x2, y2, z2) {
  const i = tracerCursor;
  tracerCursor = (tracerCursor + 1) % TRACER_CAP;
  const o = i * 6;
  tracerPositions[o] = x1; tracerPositions[o + 1] = y1; tracerPositions[o + 2] = z1;
  tracerPositions[o + 3] = x2; tracerPositions[o + 4] = y2; tracerPositions[o + 5] = z2;
  tracerExpiry[i] = performance.now() + 70;
  tracerGeo.attributes.position.needsUpdate = true;
}

function updateTracerPool(now) {
  let dirty = false;
  for (let i = 0; i < TRACER_CAP; i++) {
    if (tracerExpiry[i] === 0 || now < tracerExpiry[i]) continue;
    tracerExpiry[i] = 0;
    const o = i * 6;
    tracerPositions[o] = 0; tracerPositions[o + 1] = -9999; tracerPositions[o + 2] = 0;
    tracerPositions[o + 3] = 0; tracerPositions[o + 4] = -9999; tracerPositions[o + 5] = 0;
    dirty = true;
  }
  if (dirty) tracerGeo.attributes.position.needsUpdate = true;
}
export function hurtCop(c, a, creditId) {
  c.hp -= a;
  spawnParticles(c.x, c.mesh.position.y + 1.0, c.z, 0xdc2626, 6, 4);
  crime(0.15);
  if (c.hp <= 0) {
    const me = hooks.mpLocalId();
    if (!creditId || creditId === me) {
      gameState.cash += 40;
      pushFeed('OFFICER DOWN (+$40)', 'border-l-amber-400');
    } else {
      hooks.mpAward(creditId, 40);
    }
    crime(0.5);
    removeCop(c);
  }
}

let _starsEl = null, _starSpans = null, _lastStarCount = -1, _lastStarFlash = null;
export function updateWantedHud(t) {
  if (!_starsEl || !_starsEl.isConnected) {
    _starsEl = document.getElementById('ao-stars');
    _starSpans = null;
    _lastStarCount = -1;
    _lastStarFlash = null;
  }
  const st = _starsEl;
  if (!st) return;
  const n = stars();
  if (!_starSpans) {
    st.textContent = '';
    _starSpans = [];
    for (let i = 0; i < 5; i++) {
      const s = document.createElement('span');
      s.textContent = '★';
      s.style.color = '#475569';
      st.appendChild(s);
      _starSpans.push(s);
    }
  }
  const flash = Math.sin(t * 10) > 0;
  const shown = n > 0;
  if (st.style.display !== (shown ? 'flex' : 'none')) st.style.display = shown ? 'flex' : 'none';
  if (n === _lastStarCount && flash === _lastStarFlash) return;
  _lastStarCount = n;
  _lastStarFlash = flash;
  const lit = flash ? '#ef4444' : '#3b82f6';
  for (let i = 0; i < 5; i++) {
    const col = (i < n) ? lit : '#475569';
    if (_starSpans[i].style.color !== col) _starSpans[i].style.color = col;
  }
}

function nearestJackableCar(maxDist) {
  if (gameState.inCar || meteorDrop.active || under()) return null;
  if (gameState.screen !== 'playing') return null;
  if (gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen) return null;
  let best = null, bd2 = maxDist * maxDist;
  for (let i = 0; i < AO.cars.length; i++) {
    const c = AO.cars[i];
    if (Math.abs(c.sp) > 9) continue;
    const dx = player.x - c.x, dz = player.z - c.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bd2 && Math.abs(player.y - c.mesh.position.y) < 2.4) { bd2 = d2; best = c; }
  }
  return best;
}

function carjackCopCar(car) {
  if (!car?.driver || hooks.isCarryingPawnItem?.()) return false;
  const cx = car.x, cz = car.z, cyaw = car.yaw;
  const cy = car.mesh.position.y;
  const sideX = Math.cos(cyaw), sideZ = -Math.sin(cyaw);
  const officer = car.driver;
  officer.removeFromParent();
  spawnParticles(cx - sideX * 1.4, cy + 1.0, cz - sideZ * 1.4, 0xf8fafc, 8, 4.5);
  sfx.metalClang({ x: cx - sideX * 1.4, y: cy + 1, z: cz - sideZ * 1.4 });
  removeCopCar(car);
  const v = buildDrivableCruiser(cx, cz, cyaw, cy);
  v.root.add(officer);
  officer.rotation.y = Math.PI;
  v.driver = {
    mesh: officer,
    onLand(mesh) {
      const cop = makeCop(mesh.position.x, mesh.position.z, mesh);
      cop.atk = 0.6;
      cop.shoot = 1.1;
      setFaceMood(mesh.userData.face, 'angry', false);
      pushFeed('OFFICER YANKED FROM THE CRUISER — VEHICLE COMMANDEERED', 'border-l-rose-500');
    }
  };
  v.gearIndex = 2;
  v.rpm = 1150;
  v.speed = 0;
  v.velX = 0;
  v.velZ = 0;
  let idx = vehicles.indexOf(v);
  if (idx < 0) {
    vehicles.push(v);
    idx = vehicles.length - 1;
  }
  if (!hooks.mpIsGuest()) crime(0.5);
  hooks.mpWorldEvent({ t: 'cop_carjack', netId: car.netId, x: cx, z: cz, yaw: cyaw });
  enterVehicle(idx, 0);
  return true;
}

let _jackKeyBound = false;
function bindCarjackKey() {
  if (_jackKeyBound) return;
  _jackKeyBound = true;
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyF' || e.repeat) return;
    const tag = e.target && e.target.tagName;
    if (tag && /INPUT|TEXTAREA|SELECT/.test(tag)) return;
    const car = nearestJackableCar(3.4);
    if (!car) return;
    e.preventDefault();
    e.stopPropagation();
    carjackCopCar(car);
  }, true);
}
bindCarjackKey();

export function copFrame(dt, t) {
  updateTracerPool(performance.now());
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (!v.isPolice || !v.lr || !v.lb) continue;
    const fl = Math.sin(t * 14) > 0;
    v.lr.visible = fl;
    v.lb.visible = !fl;
  }

  if (hooks.mpIsGuest()) {
    hooks.mpGuestCopFrame(dt, t);
    updateWantedHud(t);
    gameState.jackTarget = null;
    return;
  }

  const s = stars(), pu = under();
  const targets = getAllTargets(t);

  const hitTarget = (tp, amount, label) => {
    if (tp.local) hooks.applyPlayerDamage(amount, label);
    else hooks.mpHitPlayer(tp.id, amount, label);
  };

  const alarm=AO.estateAlarm;
  const suspect=alarm?.guestId ? targets.find(t=>t.id===alarm.guestId) || targets[0] : targets[0];
  if (alarm) {
    const seesSuspect=c=>Math.hypot(c.x-suspect.x,c.z-suspect.z)<52 &&
      clearReach({x:c.x,y:c.mesh.position.y,z:c.z},suspect);
    alarm.searching=!(alarm.spotted || AO.cops.some(seesSuspect) || AO.cars.some(seesSuspect));
    if (!alarm.searching) {
      alarm.lastX=suspect.x;
      alarm.lastZ=suspect.z;
    }
  }
  if (s > 0 && !pu) {
    AO.spawnT -= dt;
    const wantF = Math.min(4, s + 1);
    const wantC = s >= 2 ? Math.min(2, Math.floor(s / 2)) : 0;
    if (AO.spawnT <= 0) {
      AO.spawnT = 3.2;
      const anchor = alarm ? {x:alarm.lastX,z:alarm.lastZ} : targets[Math.floor(Math.random() * targets.length)];
      const a = Math.random() * 6.28, r = 65 + Math.random() * 30;
      const x = anchor.x + Math.cos(a) * r, z = anchor.z + Math.sin(a) * r;
      const B = WORLD_BOUNDS;
      const inBounds = B && Number.isFinite(B.minX)
        ? (x > B.minX + 6 && x < B.maxX - 6 && z > B.minZ + 6 && z < B.maxZ - 6)
        : (x > -130 && x < 360 && z > -165 && z < 200);
      if (inBounds && !collidesHorizontally(x, z, terrainH(x,z)+.2, 1.8, 1.5)) {
        if (AO.cops.length < wantF) makeCop(x, z);
        else if (AO.cars.length < wantC) makeCar(x, z);
      }
    }
  }

  AO.calm += dt;
  let nearestAny = 99;
  for (let i = 0; i < AO.cops.length; i++) {
    const c = AO.cops[i];
    nearestAny = Math.min(nearestAny, nearestTo(c.x, c.z).dist);
  }
  for (let i = 0; i < AO.cars.length; i++) {
    const c = AO.cars[i];
    nearestAny = Math.min(nearestAny, nearestTo(c.x, c.z).dist);
  }
  // After breaking sight, the patrol converges on the last report.
  const clearance=alarm?.searching ? 9 : 22;
  const isHiding = suspect.crouching && nearestAny > clearance;
  if (alarm && !pu && (!alarm.searching || Math.hypot(suspect.x-alarm.x,suspect.z-alarm.z)<35)) AO.calm=0;
  const calmThreshold = isHiding ? 3.0 : 5.5;
  if (AO.calm > calmThreshold && nearestAny > clearance) {
    const hideMult = isHiding ? 2.5 : 1.0;
    AO.heat = Math.max(0, AO.heat - dt * (nearestAny > 45 ? 0.35 : 0.18) * hideMult);
  }
  if (pu) AO.heat = Math.max(0, AO.heat - dt * 0.25);
  if (alarm && AO.heat===0) { clearWantedLevel(); return; }

  AO.lastAtk -= dt;
  for (let wi = 0; wi < projectileWieners.length; wi++) {
    const w = projectileWieners[wi];
    if (w.copHit) continue;
    for (let i = AO.cops.length - 1; i >= 0; i--) {
      const c = AO.cops[i];
      const dx = w.x - c.x, dz = w.z - c.z;
      if (dx * dx + dz * dz < 1 && w.y < c.mesh.position.y + 2 && w.y > c.mesh.position.y - 0.2) {
        w.copHit = 1;
        hurtCop(c, RIGHT_WEAPONS.hotdog_shooter.damage, w.by);
        break;
      }
    }
  }

  for (let i = AO.cops.length - 1; i >= 0; i--) {
    const c = AO.cops[i];
    const tgt = alarm ? suspect : nearestTo(c.x,c.z,targets).tgt;
    const dx = (alarm?.lastX ?? tgt.x) - c.x, dz = (alarm?.lastZ ?? tgt.z) - c.z;
    const d = Math.hypot(dx,dz);
    const dd = d || 1;
    const py = tgt.inCar ? (tgt.carY === undefined ? tgt.y : tgt.carY) : tgt.y;
    if (pu || s === 0) {
      c.mesh.visible = true;
      if (s === 0 && d > 60) { removeCop(c); continue; }
    }
    const isSearching = alarm?.searching || (tgt.crouching && d > 12);
    const want = isSearching ? (d>2 ? 2.2 : 0) : (d > (tgt.inCar ? 6 : 8) ? 4.2 : 0);
    const vx = dx / dd * want * dt, vz = dz / dd * want * dt;
    if (!collidesHorizontally(c.x + vx, c.z, c.mesh.position.y, 1.7, 0.4)) c.x += vx;
    if (!collidesHorizontally(c.x, c.z + vz, c.mesh.position.y, 1.7, 0.4)) c.z += vz;
    const copGround = rapierGroundY(
      c.x,
      c.z,
      c.mesh.position.y,
      () => computeSupportFloor(c.x, c.z, c.mesh.position.y + 0.9, 0.4),
      c._rapierCol || null
    );
    c.mesh.position.set(c.x, copGround + Math.abs(Math.sin(t * 9 + c.x)) * 0.04 * (want > 0), c.z);
    syncKinematicCapsule(c, 0.28, 0.58, copGround + 0.86);
    checkVehicleStrike(c.x, copGround, c.z, 0.28, c, dt, (spd, _yaw, isLocalDriver) => {
      hurtCop(c, Math.round(spd * 6.5), isLocalDriver ? hooks.mpLocalId() : undefined);
    });
    c.mesh.rotation.y = Math.atan2(dx, dz);
    const u = c.mesh.userData;
    const legSw = want > 0 ? Math.sin(t * 9 + c.x) * 0.62 : 0;
    if (u && u.legL && u.legR) {
      u.legL.rotation.x = -(legSw);
      u.legR.rotation.x = -(-legSw);
      if (u.kneeL) u.kneeL.rotation.x = -(Math.max(0, -legSw * 0.55));
      if (u.kneeR) u.kneeR.rotation.x = -(Math.max(0, legSw * 0.55));
    }
    if (u && u.armR && u.armL) {
      if (d < 28 && !pu && s > 0 && !isSearching) {
        const dy = (py + 1.1) - (c.mesh.position.y + 1.4);
        const pitchAngle = Math.atan2(dy, Math.max(0.1, dd));
        u.armR.rotation.order = 'YXZ';
        u.armR.rotation.x = -(-Math.PI / 2 + pitchAngle);
        u.armR.rotation.y = 0;
        u.armR.rotation.z = -0.08;
        if (u.elbowR) u.elbowR.rotation.x = 0.18;
        u.armL.rotation.order = 'YXZ';
        u.armL.rotation.x = -(-1.1 + pitchAngle * 0.5);
        u.armL.rotation.y = 0.25;
        u.armL.rotation.z = 0.35;
        if (u.elbowL) u.elbowL.rotation.x = 0.35;
      } else {
        const sw = want > 0 ? Math.sin(t * 8 + c.x) * 0.5 : 0;
        u.armR.rotation.order = 'XYZ';
        u.armR.rotation.x = -(-sw); u.armR.rotation.y = 0; u.armR.rotation.z = 0;
        u.armL.rotation.order = 'XYZ';
        u.armL.rotation.x = -(sw); u.armL.rotation.y = 0; u.armL.rotation.z = 0;
        if (u.elbowR) u.elbowR.rotation.x = -(want > 0 ? -0.18 : -0.06);
        if (u.elbowL) u.elbowL.rotation.x = -(want > 0 ? -0.18 : -0.06);
      }
    }
    c.shoot -= dt;
    c.atk -= dt;
    if (!s || pu || isSearching || (d<18 && !clearReach(c.mesh.position,tgt))) continue;
    if (d < 2.0 && c.atk <= 0 && Math.abs(py - c.mesh.position.y) < 2.5) {
      c.atk = 1.3;
      hitTarget(tgt, 6, 'OFFICER BATON');
    } else if (d < 18 && d > 2.0 && c.shoot <= 0 && Math.abs(py - c.mesh.position.y) < 4 && !isSearching) {
      c.shoot = 1.6 + Math.random() * 0.8;
      sfx.playAt('shot', npcPosition(c, 1.3), 0.55, 1.1);
      tracer(
        c.x, c.mesh.position.y + 1.3, c.z,
        tgt.x + (Math.random() - 0.5) * 1.2, tgt.y + 1, tgt.z + (Math.random() - 0.5) * 1.2
      );
      if (Math.random() < 0.28) hitTarget(tgt, Math.max(2, 3 + s * 0.6), 'POLICE FIRE');
    }
  }

  for (let i = AO.cars.length - 1; i >= 0; i--) {
    const c = AO.cars[i];
    const tgt = alarm ? suspect : nearestTo(c.x,c.z,targets).tgt;
    const dx = (alarm?.lastX ?? tgt.x) - c.x, dz = (alarm?.lastZ ?? tgt.z) - c.z;
    const d = Math.hypot(dx,dz);
    const want = Math.atan2(dx, dz);
    let dy = want - c.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    c.yaw += Math.max(-2.2 * dt, Math.min(2.2 * dt, dy * 3 * dt)) * (c.sp > 3 ? 1 : 2);
    const tgtSp = d > 14 ? (22 + s * 2) : (d > 7 ? 8 : 0);
    c.sp += (tgtSp - c.sp) * Math.min(1, dt * 1.2);
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw);
    const sl = (terrainH(c.x + fx * 2, c.z + fz * 2) - terrainH(c.x, c.z)) / 2;
    if (sl > 0 && sl < 5) c.sp -= 9.8 * sl * dt * 0.8;
    const moveX = fx * c.sp * dt, moveZ = fz * c.sp * dt;
    const moveDistance = Math.hypot(moveX, moveZ);
    const moveSteps = Math.max(1, Math.ceil(moveDistance / 0.4));
    let blocked = false;
    for (let step = 1; step <= moveSteps; step++) {
      const fraction = step / moveSteps;
      if (collidesHorizontally(c.x + moveX * fraction, c.z + moveZ * fraction, c.mesh.position.y, 1.2, 1.5)) {
        blocked = true;
        break;
      }
    }
    if (blocked) {
      if (Math.abs(c.sp) > 5) sfx.crash(c.mesh.position, Math.min(1, Math.abs(c.sp) / 23));
      c.sp *= -0.3; c.yaw += 0.6; c.stuck += dt;
    } else {
      c.x += moveX; c.z += moveZ; c.stuck = Math.max(0, c.stuck - dt);
    }
    const carRefY = Number.isFinite(c.mesh.position.y) ? c.mesh.position.y : (terrainH(c.x, c.z) || 0);
    const gy = rapierGroundY(
      c.x,
      c.z,
      carRefY,
      () => computeSupportFloor(c.x, c.z, carRefY + 1.8, 1.2),
      c._rapierCol || null
    );
    const hFront = rapierGroundY(c.x + fx * 2, c.z + fz * 2, gy, () => terrainH(c.x + fx * 2, c.z + fz * 2), c._rapierCol || null);
    const hBack = rapierGroundY(c.x - fx * 2, c.z - fz * 2, gy, () => terrainH(c.x - fx * 2, c.z - fz * 2), c._rapierCol || null);
    c.mesh.position.set(c.x, gy + 0.02, c.z);
    c.mesh.rotation.order = 'YXZ';
    c.mesh.rotation.y = c.yaw;
    c.mesh.rotation.x = -Math.atan2(hFront - hBack, 4);
    syncKinematicHull(c, 0.96, 0.65, 2.15, gy + 0.72, c.yaw);
    const fl = Math.sin(t * 14) > 0;
    c.lr.visible = fl;
    c.lb.visible = !fl;
    if (s && !alarm?.searching && d < 3.3 && !pu && Math.abs(c.sp) > 5) {
      if (tgt.inCar) sfx.crash(c.mesh.position, Math.min(1, Math.abs(c.sp) / 23));
      hitTarget(tgt, 8, 'POLICE RAM');
      c.sp *= 0.4;
      if (tgt.local && gameState.inCar) {
        const v = vehicles[gameState.activeCarIndex];
        if (v) v.speed *= 0.7;
      }
    }
    for (let vi = 0; vi < vehicles.length; vi++) {
      const v = vehicles[vi];
      const drivenLocal = gameState.inCar && gameState.activeCarIndex === vi;
      const owner = hooks.mpCarOwner ? hooks.mpCarOwner(vi) : null;
      if (!drivenLocal && !(owner && owner !== hooks.mpLocalId())) continue;
      const vdx = v.x - c.x, vdz = v.z - c.z;
      if (vdx * vdx + vdz * vdz < 9 && Math.abs(v.speed) > 7) {
        sfx.crash(c.mesh.position, Math.min(1, Math.abs(v.speed) / 23));
        c.hp -= Math.abs(v.speed) * 5;
        v.speed *= 0.8;
        spawnParticles(c.x, c.mesh.position.y + 0.8, c.z, 0xf59e0b, 8, 6);
      }
    }
    if (c.hp <= 0 || c.stuck > 6 || (s === 0 && d > 90)) {
      spawnParticles(c.x, c.mesh.position.y + 0.8, c.z, 0xf97316, 16, 8);
      removeCopCar(c);
    }
  }

  const jack = nearestJackableCar(3.4);
  gameState.jackTarget = jack;

  updateWantedHud(t);
}

export const rats = [];

export function buildSewerRats() {
  [[-110, -30], [-70, -30], [-20, -30], [34, -30], [100, -30], [20, -50], [20, -10], [20, 50], [20, 85], [0, 24]]
    .forEach((q, i) => {
      if (!sewerOK(q[0], q[1], 0.3)) return;
      const m = buildRatMesh();
      m.position.set(q[0], SFY + 0.1, q[1]);
      worldRoot.add(m);
      rats.push({ mesh: m, x: q[0], z: q[1], hx: q[0], hz: q[1], bite: 0, ph: i * 1.7, dead: false });
    });
}
export function reviveRats() {
  for (const r of rats) {
    r.dead = false;
    r.x = r.hx;
    r.z = r.hz;
    r.mesh.visible = true;
  }
}
export function killRat(r, creditId) {
  if (r.dead) return;
  r.dead = true;
  r.mesh.visible = false;
  spawnParticles(r.x, SFY + 0.3, r.z, 0x7c2d12, 6, 3);
  const me = hooks.mpLocalId();
  if (!creditId || creditId === me) gameState.cash += 5;
  else hooks.mpAward(creditId, 5);
  sfx.hit(r.mesh.position);
}
export function ratFrame(dt, t) {
  if (hooks.mpIsGuest()) { hooks.mpGuestRatFrame(dt, t); return; }
  if (!under() || climb.on) return;
  if (Math.random() < dt * 0.5) {
    const nearby = rats.filter(r => !r.dead && Math.hypot(player.x - r.x, player.z - r.z) < 26);
    const rat = nearby[Math.floor(Math.random() * nearby.length)];
    if (rat) sfx.playAt('squeak', rat.mesh.position, 0.29, 0.88 + Math.random() * 0.22);
  }
  const targets = fillTargets('sewer');

  for (let ri = 0; ri < rats.length; ri++) {
    const r = rats[ri];
    if (r.dead) continue;
    let tgt = targets[0], bd2 = Infinity;
    for (let i = 0; i < targets.length; i++) {
      const tp = targets[i];
      const tdx = tp.x - r.x, tdz = tp.z - r.z;
      const d2 = tdx * tdx + tdz * tdz;
      if (d2 < bd2) { bd2 = d2; tgt = tp; }
    }
    const dx = tgt.x - r.x, dz = tgt.z - r.z;
    const d = Math.hypot(dx, dz) || 1;
    let tx, tz, sp;
    if (d < 14) { tx = dx / d; tz = dz / d; sp = d > 0.9 ? 4.6 : 0; }
    else { tx = Math.sin(t * 0.7 + r.ph); tz = Math.cos(t * 0.5 + r.ph); sp = 1.2; }
    const nx = r.x + tx * sp * dt, nz = r.z + tz * sp * dt;
    if (sewerOK(nx, nz, 0.2)) { r.x = nx; r.z = nz; }
    r.mesh.position.set(r.x, SFY + 0.1 + Math.abs(Math.sin(t * 14 + r.ph)) * 0.04, r.z);
    r.mesh.rotation.y = Math.atan2(tx, tz);
    r.bite -= dt;
    if (d < 1 && r.bite <= 0 && Math.abs(tgt.y - SFY) < 2) {
      r.bite = 1;
      if (tgt.local) hooks.applyPlayerDamage(3, 'SEWER RAT');
      else hooks.mpHitPlayer(tgt.id, 3, 'SEWER RAT');
      sfx.playAt('squeak', r.mesh.position, 0.4, 1.22);
    }
    let hitW = null;
    for (let wi = 0; wi < projectileWieners.length; wi++) {
      const w = projectileWieners[wi];
      if (w.ratHit) continue;
      const wdx = w.x - r.x, wdz = w.z - r.z;
      if (wdx * wdx + wdz * wdz < 0.64 && Math.abs(w.y - (SFY + 0.2)) < 1.2) { hitW = w; break; }
    }
    if (hitW) {
      hitW.ratHit = 1;
      killRat(r, hitW.by);
      hooks.mpWorldEvent({ t: 'rat_dead', i: ri });
    }
  }
}

export const bears = [];
export const deer = [];
export const deerHerds = [];

const SOUTHERN_FOREST_BOUNDS = { minX: -200, maxX: 420, minZ: -1015, maxZ: -580 };
const BEAR_ZONE = { minX: -150, maxX: 400, minZ: -985, maxZ: -615, minH: 2.0, maxH: 18.0 };
const DEER_ZONE = { minX: -180, maxX: 410, minZ: -995, maxZ: -595, minH: 0.5, maxH: 12.0 };

function distToSegment2D(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az;
  const wx = px - ax, wz = pz - az;
  const len2 = vx * vx + vz * vz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, (wx * vx + wz * vz) / len2)) : 0;
  const cx = ax + t * vx, cz = az + t * vz;
  return Math.hypot(px - cx, pz - cz);
}

function terrainSlopeGradient(x, z, step = 1.2) {
  const hL = terrainH(x - step, z);
  const hR = terrainH(x + step, z);
  const hD = terrainH(x, z - step);
  const hU = terrainH(x, z + step);
  if (!Number.isFinite(hL) || !Number.isFinite(hR) || !Number.isFinite(hD) || !Number.isFinite(hU)) {
    return 99;
  }
  const gx = (hR - hL) / (2 * step);
  const gz = (hU - hD) / (2 * step);
  return Math.hypot(gx, gz);
}

function isSouthernForestExcluded(x, z, h = terrainH(x, z)) {
  if (!Number.isFinite(h)) return true;
  if (h <= 0.3) return true;
  if (terrainSlopeGradient(x, z, 1.5) > 0.65) return true;
  if (Math.abs(z + 695) < 8 && x > -200 && x < 420) return true;
  const rsx = x - 0, rsz = z + 635;
  if (rsx * rsx + rsz * rsz < 20 * 20) return true;
  return false;
}

function wildlifeBlocked(x, z, radius = 0.55) {
  if (x < SOUTHERN_FOREST_BOUNDS.minX + 4 || x > SOUTHERN_FOREST_BOUNDS.maxX - 4 ||
      z < SOUTHERN_FOREST_BOUNDS.minZ + 4 || z > SOUTHERN_FOREST_BOUNDS.maxZ - 4) {
    return true;
  }
  const h = terrainH(x, z);
  if (isSouthernForestExcluded(x, z, h)) return true;

  const candidates = querySolidBoxes(x - radius, x + radius, z - radius, z + radius);
  for (let i = 0; i < candidates.length; i++) {
    const wb = candidates[i];
    if (wb.maxY <= 0.45 || wb.minY >= 1.8) continue;
    if (x + radius > wb.minX && x - radius < wb.maxX && z + radius > wb.minZ && z - radius < wb.maxZ) return true;
  }
  return false;
}

function alignAnimalToTerrain(animal, dt) {
  const col = animal._rapierCol || null;
  const h = rapierGroundY(animal.x, animal.z, animal.y, () => terrainH(animal.x, animal.z), col);
  if (Number.isFinite(h)) animal.y = h;

  const fx = Math.sin(animal.yaw), fz = Math.cos(animal.yaw);
  const rx = Math.cos(animal.yaw), rz = -Math.sin(animal.yaw);
  const probe = animal.kind === 'bear' ? 0.85 : 0.72;
  const sideProbe = animal.kind === 'bear' ? 0.50 : 0.36;

  const hF = rapierGroundY(animal.x + fx * probe, animal.z + fz * probe, h, () => terrainH(animal.x + fx * probe, animal.z + fz * probe), col);
  const hB = rapierGroundY(animal.x - fx * probe, animal.z - fz * probe, h, () => terrainH(animal.x - fx * probe, animal.z - fz * probe), col);
  const hL = rapierGroundY(animal.x + rx * sideProbe, animal.z + rz * sideProbe, h, () => terrainH(animal.x + rx * sideProbe, animal.z + rz * sideProbe), col);
  const hR = rapierGroundY(animal.x - rx * sideProbe, animal.z - rz * sideProbe, h, () => terrainH(animal.x - rx * sideProbe, animal.z - rz * sideProbe), col);

  const targetPitch = Number.isFinite(hF) && Number.isFinite(hB)
    ? Math.max(-0.62, Math.min(0.62, -Math.atan2(hF - hB, probe * 2)))
    : 0;
  const targetRoll = Number.isFinite(hL) && Number.isFinite(hR)
    ? Math.max(-0.42, Math.min(0.42, Math.atan2(hL - hR, sideProbe * 2)))
    : 0;

  const blend = Math.min(1, dt * 8.5);
  animal.pitch += (targetPitch - animal.pitch) * blend;
  animal.roll += (targetRoll - animal.roll) * blend;

  if (animal.mesh) {
    animal.mesh.position.set(animal.x, animal.y + (animal.bounceY || 0), animal.z);
    animal.mesh.rotation.order = 'YXZ';
    animal.mesh.rotation.y = animal.yaw;
    animal.mesh.rotation.x = animal.pitch + (animal.extraPitch || 0);
    animal.mesh.rotation.z = animal.roll + (animal.extraRoll || 0);
  }
}

function animateQuadruped(animal, moveSpeed, dt, elapsed) {
  const u = animal.mesh && animal.mesh.userData;
  if (!u || !u.legFL) return;

  const isBear = animal.kind === 'bear';
  const sprintThresh = isBear ? 4.4 : 4.8;
  const bounding = moveSpeed >= sprintThresh;

  if (moveSpeed > 0.05) {
    const rate = bounding ? (isBear ? 11.5 : 14.5) : (isBear ? 5.6 : 7.4);
    animal.walkCycle += dt * rate;
    const amp = bounding ? (isBear ? 0.72 : 0.88) : (isBear ? 0.44 : 0.52);

    if (bounding) {
      const fSw = Math.sin(animal.walkCycle) * amp;
      const bSw = Math.sin(animal.walkCycle - 0.85) * amp * 1.05;
      u.legFL.rotation.x = fSw;
      u.legFR.rotation.x = fSw * 0.92;
      u.legBL.rotation.x = bSw;
      u.legBR.rotation.x = bSw * 0.92;
      animal.bounceY = Math.max(0, Math.sin(animal.walkCycle * 2)) * (isBear ? 0.07 : 0.14);
      if (u.hip) u.hip.rotation.z = Math.sin(animal.walkCycle) * 0.04;
    } else {
      const sw = Math.sin(animal.walkCycle) * amp;
      u.legFL.rotation.x = sw;
      u.legBR.rotation.x = sw;
      u.legFR.rotation.x = -sw;
      u.legBL.rotation.x = -sw;
      animal.bounceY = Math.abs(Math.sin(animal.walkCycle)) * (isBear ? 0.025 : 0.03);
      if (u.hip) u.hip.rotation.z = Math.sin(animal.walkCycle) * (isBear ? 0.045 : 0.02);
    }
  } else {
    animal.bounceY = 0;
    const relax = Math.min(1, dt * 10);
    u.legFL.rotation.x += (0 - u.legFL.rotation.x) * relax;
    u.legFR.rotation.x += (0 - u.legFR.rotation.x) * relax;
    u.legBL.rotation.x += (0 - u.legBL.rotation.x) * relax;
    u.legBR.rotation.x += (0 - u.legBR.rotation.x) * relax;
    if (u.hip) u.hip.rotation.z += (0 - u.hip.rotation.z) * relax;
  }

  let targetNeckX = 0;
  let targetHeadX = 0;
  let targetHeadY = 0;
  let targetTailX = 0;

  if (animal.kind === 'bear') {
    if (animal.state === 'eat_deer') {
      targetNeckX = 0.56;
      targetHeadX = 0.34 + Math.sin(elapsed * 9.0 + animal.id) * 0.14;
      targetHeadY = Math.sin(elapsed * 4.5 + animal.id) * 0.16;
    } else if (animal.state === 'warn') {
      targetNeckX = 0.24;
      targetHeadY = Math.sin(elapsed * 3.8 + animal.id) * 0.28;
    } else if (animal.state === 'chase' || animal.state === 'hunt_deer') {
      targetNeckX = 0.30;
      targetHeadX = -0.12;
    } else {
      targetNeckX = 0.08 + Math.sin(elapsed * 1.4 + animal.id) * 0.05;
      targetHeadY = Math.sin(elapsed * 0.9 + animal.id * 1.7) * 0.18;
    }
  } else {
    if (animal.state === 'flee') {
      targetNeckX = -0.14;
      targetTailX = 1.15;
    } else if (animal.state === 'graze') {
      targetNeckX = 0.92;
      targetHeadX = 0.32 + Math.sin(elapsed * 6.5 + animal.id) * 0.08;
      targetHeadY = Math.sin(elapsed * 1.8 + animal.id) * 0.14;
      targetTailX = Math.sin(elapsed * 3.0 + animal.id) * 0.12;
    } else {
      targetNeckX = 0.05;
      targetHeadY = Math.sin(elapsed * 1.5 + animal.id * 2.1) * 0.25;
      targetTailX = Math.sin(elapsed * 2.2 + animal.id) * 0.10;
    }
  }

  const nBlend = Math.min(1, dt * 6.5);
  if (u.neck) u.neck.rotation.x += (targetNeckX - u.neck.rotation.x) * nBlend;
  if (u.head) {
    u.head.rotation.x += (targetHeadX - u.head.rotation.x) * nBlend;
    u.head.rotation.y += (targetHeadY - u.head.rotation.y) * nBlend;
  }
  if (u.tail) u.tail.rotation.x += (targetTailX - u.tail.rotation.x) * nBlend;
}

let _wildlifeInitialized = false;
export function prewarmWildlife() { ensureWildlifeInit(); }
function ensureWildlifeInit() {
  if (_wildlifeInitialized) return;
  _wildlifeInitialized = true;

  const bearVariants = ['grizzly', 'black', 'grizzly', 'black', 'grizzly'];
  const TARGET_BEARS = 5;
  let attempts = 0;
  while (bears.length < TARGET_BEARS && attempts < 1400) {
    attempts++;
    const rx = BEAR_ZONE.minX + hash01(attempts * 13.7 + 1.1) * (BEAR_ZONE.maxX - BEAR_ZONE.minX);
    const rz = BEAR_ZONE.minZ + hash01(attempts * 29.3 + 4.7) * (BEAR_ZONE.maxZ - BEAR_ZONE.minZ);
    const h = terrainH(rx, rz);
    if (!Number.isFinite(h) || h < BEAR_ZONE.minH || h > BEAR_ZONE.maxH) continue;
    if (wildlifeBlocked(rx, rz, 0.9)) continue;

    let tooClose = false;
    for (let i = 0; i < bears.length; i++) {
      const dx = bears[i].homeX - rx, dz = bears[i].homeZ - rz;
      if (dx * dx + dz * dz < 60 * 60) { tooClose = true; break; }
    }
    if (tooClose) continue;

    const idx = bears.length;
    const variant = bearVariants[idx % bearVariants.length];
    bears.push({
      id: idx,
      kind: 'bear',
      name: variant === 'black' ? 'BLACK BEAR' : 'GRIZZLY BEAR',
      variant,
      scale: 0.96 + hash01(idx * 9.2 + 3.1) * 0.16,
      homeX: rx,
      homeZ: rz,
      x: rx,
      y: h,
      z: rz,
      yaw: hash01(idx * 5.4) * Math.PI * 2,
      pitch: 0,
      roll: 0,
      extraPitch: 0,
      extraRoll: 0,
      bounceY: 0,
      state: 'roam',
      hp: 260,
      maxHp: 260,
      agitation: 0,
      ignoreCool: 0,
      warnFeedCool: 0,
      attackCooldown: 0,
      huntCooldown: 20 + idx * 9,
      eatTimer: 0,
      targetDeer: null,
      wanderX: rx,
      wanderZ: rz,
      turnTimer: 2 + hash01(idx * 3.1) * 4,
      walkCycle: hash01(idx * 7.7) * 6,
      stunTimer: 0,
      deadTimer: 0,
      mesh: null,
      spawned: false,
      carcass: null
    });
  }

  const TARGET_HERDS = 6;
  let herdAttempts = 0;
  while (deerHerds.length < TARGET_HERDS && herdAttempts < 1600) {
    herdAttempts++;
    const hx = DEER_ZONE.minX + hash01(herdAttempts * 17.3 + 8.2) * (DEER_ZONE.maxX - DEER_ZONE.minX);
    const hz = DEER_ZONE.minZ + hash01(herdAttempts * 31.9 + 2.6) * (DEER_ZONE.maxZ - DEER_ZONE.minZ);
    const h = terrainH(hx, hz);
    if (!Number.isFinite(h) || h < DEER_ZONE.minH || h > DEER_ZONE.maxH) continue;
    if (wildlifeBlocked(hx, hz, 0.65)) continue;
    if (terrainSlopeGradient(hx, hz, 1.5) > 0.5) continue;

    let herdTooClose = false;
    for (let i = 0; i < deerHerds.length; i++) {
      const dx = deerHerds[i].homeX - hx, dz = deerHerds[i].homeZ - hz;
      if (dx * dx + dz * dz < 45 * 45) { herdTooClose = true; break; }
    }
    if (herdTooClose) continue;

    const herdIdx = deerHerds.length;
    const herdSize = 2 + Math.floor(hash01(herdIdx * 11.3 + 5.9) * 3);
    const herd = {
      id: herdIdx,
      homeX: hx,
      homeZ: hz,
      anchorX: hx,
      anchorZ: hz,
      wanderTimer: 4 + hash01(herdIdx * 4.1) * 5,
      spookTimer: 0,
      threatX: hx,
      threatZ: hz,
      members: []
    };
    deerHerds.push(herd);

    const species = herdIdx % 3 === 1 ? 'mule' : 'whitetail';
    for (let m = 0; m < herdSize; m++) {
      const variant = m === 0 ? 'buck' : (m === 3 ? 'fawn' : 'doe');
      const ang = (m / herdSize) * Math.PI * 2 + hash01(herdIdx * 10 + m) * 0.8;
      const rad = 2.0 + hash01(herdIdx * 20 + m) * 4.5;
      let dx = hx + Math.cos(ang) * rad;
      let dz = hz + Math.sin(ang) * rad;
      let dh = terrainH(dx, dz);
      if (!Number.isFinite(dh) || dh < DEER_ZONE.minH || dh > DEER_ZONE.maxH || wildlifeBlocked(dx, dz, 0.5)) {
        dx = hx;
        dz = hz;
        dh = h;
      }

      const dObj = {
        id: deer.length,
        kind: 'deer',
        name: variant === 'buck' ? 'WHITETAIL BUCK' : variant === 'fawn' ? 'DEER FAWN' : 'WHITETAIL DOE',
        variant,
        species,
        herd,
        homeX: dx,
        homeZ: dz,
        x: dx,
        y: dh,
        z: dz,
        yaw: hash01(deer.length * 6.3) * Math.PI * 2,
        pitch: 0,
        roll: 0,
        extraPitch: 0,
        extraRoll: 0,
        bounceY: 0,
        state: m % 2 === 0 ? 'graze' : 'move',
        stateTimer: 2 + hash01(deer.length * 3.7) * 5,
        goalX: dx,
        goalZ: dz,
        hp: variant === 'fawn' ? 35 : 65,
        maxHp: variant === 'fawn' ? 35 : 65,
        walkCycle: hash01(deer.length * 8.1) * 6,
        deadTimer: 0,
        mesh: null,
        spawned: false,
        carcass: null
      };
      deer.push(dObj);
      herd.members.push(dObj);
    }
  }
}

export const carcasses = [];

function createCarcass(animal) {
  removeRapierEntity(animal);
  const carcassGroup = new THREE.Group();
  let bodyMesh = animal.mesh;
  if (!bodyMesh) {
    bodyMesh = animal.kind === 'bear'
      ? buildBearMesh({ id: animal.id, variant: animal.variant, scale: animal.scale })
      : buildDeerMesh({ id: animal.id, variant: animal.variant, species: animal.species });
  } else {
    worldRoot.remove(bodyMesh);
  }
  animal.mesh = null;
  bodyMesh.position.set(0, 0, 0);
  bodyMesh.rotation.set(0, 0, 0);
  carcassGroup.add(bodyMesh);
  carcassGroup.rotation.z = Math.PI / 2;
  carcassGroup.rotation.y = animal.yaw || 0;
  carcassGroup.position.set(animal.x, animal.y + 0.25, animal.z);
  worldRoot.add(carcassGroup);

  const carcass = {
    id: animal.id,
    kind: animal.kind,
    variant: animal.variant,
    x: animal.x,
    y: animal.y,
    z: animal.z,
    mesh: carcassGroup,
    collected: false,
    despawnTimer: 300
  };
  carcasses.push(carcass);
  return carcass;
}

function despawnAnimal(animal) {
  removeRapierEntity(animal);
  if (animal.mesh) {
    worldRoot.remove(animal.mesh);
    freeGeo(animal.mesh);
    animal.mesh = null;
  }
  if (animal.carcass) {
    const idx = carcasses.indexOf(animal.carcass);
    if (idx !== -1) {
      worldRoot.remove(animal.carcass.mesh);
      freeGeo(animal.carcass.mesh);
      carcasses.splice(idx, 1);
    }
    animal.carcass = null;
  }
  if (animal.state === 'dead') {
    animal.state = animal.kind === 'bear' ? 'roam' : 'graze';
    animal.hp = animal.maxHp;
    animal.extraPitch = 0;
    animal.extraRoll = 0;
    animal.x = animal.homeX;
    animal.z = animal.homeZ;
  }
  animal.spawned = false;
}

function steerAnimalStep(animal, targetYaw, speed, dt, minH, maxH, maxSlope = 0.95) {
  if (speed <= 0) return false;
  let dy = targetYaw - animal.yaw;
  dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  const turnRate = speed > 4.5 ? 5.2 : 3.0;
  animal.yaw += Math.max(-turnRate * dt, Math.min(turnRate * dt, dy));

  const tryAngles = [0, 0.45, -0.45, 0.95, -0.95, 1.55, -1.55, Math.PI];
  for (let a = 0; a < tryAngles.length; a++) {
    const yawTest = animal.yaw + tryAngles[a];
    const nx = animal.x + Math.sin(yawTest) * speed * dt;
    const nz = animal.z + Math.cos(yawTest) * speed * dt;
    const nh = terrainH(nx, nz);
    if (!Number.isFinite(nh) || nh < minH || nh > maxH) continue;
    if (wildlifeBlocked(nx, nz, animal.kind === 'bear' ? 0.7 : 0.45)) continue;
    if (maxSlope < 0.9 && terrainSlopeGradient(nx, nz, 1.2) > maxSlope) continue;

    animal.yaw = yawTest;
    animal.x = nx;
    animal.z = nz;
    return true;
  }
  animal.yaw += Math.PI * 0.5 * dt;
  return false;
}

export function damageWildlife(animal, amount, knockYaw) {
  if (!animal || animal.state === 'dead') return;
  sfx.hit(npcPosition(animal, 0.85));
  spawnParticles(animal.x, animal.y + 0.85, animal.z, 0xdc2626, 7, 4.5);
  animal.hp = Math.max(0, animal.hp - amount);

  if (animal.kind==='tiger') return hurtTiger(animal);
  if (animal.kind === 'bear') {
    animal.agitation = 1.0;
    animal.ignoreCool = 0;
    if (animal.hp <= 0) {
      animal.state = 'dead';
      animal.deadTimer = 2.0;
      animal.extraRoll = Math.PI / 2;
      removeRapierEntity(animal);
      pushFeed(`${animal.name} WAS TAKEN DOWN!`, 'border-l-amber-400');
    } else {
      animal.state = 'chase';
      animal.stunTimer = 0.25;
      pushFeed(`YOU PROVOKED THE ${animal.name}! IT'S CHARGING!`, 'border-l-rose-500');
    }
  } else if (animal.kind === 'deer') {
    if (animal.hp <= 0) {
      animal.state = 'dead';
      animal.deadTimer = 2.0;
      animal.extraRoll = Math.PI / 2;
      removeRapierEntity(animal);
      pushFeed(`${animal.name} COLLAPSED!`, 'border-l-amber-400');
    }
    if (animal.herd) {
      animal.herd.spookTimer = 6.5;
      animal.herd.threatX = animal.x - Math.sin(knockYaw) * 4;
      animal.herd.threatZ = animal.z - Math.cos(knockYaw) * 4;
    }
  }
}

let _lastTrackPlayerX = null;
let _lastTrackPlayerZ = null;
let _trackedPlayerSpeed = 0;

export function updateWildlife(dt, elapsed) {
  ensureWildlifeInit();

  const SPAWN_DIST = 120;
  const DESPAWN_DIST = 165;
  const targets = getAllTargets(elapsed);
  const localTgt = targets[0];

  if (localTgt) {
    if (_lastTrackPlayerX !== null && dt > 0.0001) {
      const moved = Math.hypot(localTgt.x - _lastTrackPlayerX, localTgt.z - _lastTrackPlayerZ);
      const instSpeed = moved / dt;
      _trackedPlayerSpeed += (instSpeed - _trackedPlayerSpeed) * Math.min(1, dt * 10);
    }
    _lastTrackPlayerX = localTgt.x;
    _lastTrackPlayerZ = localTgt.z;
  }

  for (let i = carcasses.length - 1; i >= 0; i--) {
    const c = carcasses[i];
    c.despawnTimer -= dt;
    if (c.despawnTimer <= 0) {
      worldRoot.remove(c.mesh);
      freeGeo(c.mesh);
      carcasses.splice(i, 1);
    }
  }

  updatePigeons(dt, elapsed);

  for (let hi = 0; hi < deerHerds.length; hi++) {
    const herd = deerHerds[hi];
    if (herd.spookTimer > 0) herd.spookTimer -= dt;

    herd.wanderTimer -= dt;
    if (herd.wanderTimer <= 0 && herd.spookTimer <= 0) {
      herd.wanderTimer = 7 + Math.random() * 7;
      for (let tries = 0; tries < 8; tries++) {
        const a = Math.random() * Math.PI * 2;
        const r = 6 + Math.random() * 18;
        const cx = herd.homeX + Math.cos(a) * r;
        const cz = herd.homeZ + Math.sin(a) * r;
        const ch = terrainH(cx, cz);
        if (Number.isFinite(ch) && ch >= DEER_ZONE.minH && ch <= DEER_ZONE.maxH &&
            !wildlifeBlocked(cx, cz, 0.8) && terrainSlopeGradient(cx, cz, 1.4) <= 0.45) {
          herd.anchorX = cx;
          herd.anchorZ = cz;
          break;
        }
      }
    }
  }

  for (let i = 0; i < deer.length; i++) {
    const d = deer[i];
    const { tgt, dist: distToPlayer, distSq: distSqToPlayer } = nearestTo(d.x, d.z, targets);

    if (!d.spawned && d.state !== 'dead' && distSqToPlayer < SPAWN_DIST * SPAWN_DIST) {
      d.y = rapierGroundY(d.x, d.z, terrainH(d.x, d.z), () => terrainH(d.x, d.z));
      if (!Number.isFinite(d.y)) d.y = 2.0;
      d.mesh = buildDeerMesh({ id: d.id, variant: d.variant, species: d.species });
      worldRoot.add(d.mesh);
      d.spawned = true;
      alignAnimalToTerrain(d, 1);
    } else if (d.spawned && distSqToPlayer > DESPAWN_DIST * DESPAWN_DIST) {
      despawnAnimal(d);
      continue;
    }

    if (d.state === 'dead') {
      d.deadTimer -= dt;
      if (d.spawned) alignAnimalToTerrain(d, dt);

      if (d.deadTimer <= 0 && !d.carcass) {
        d.carcass = createCarcass(d);
        d.spawned = false;
      }

      if (d.carcass && (d.carcass.collected || d.carcass.despawnTimer <= 0)) {
        d.state = 'graze';
        d.hp = d.maxHp;
        d.extraPitch = 0;
        d.extraRoll = 0;
        d.x = d.herd.anchorX + (Math.random() - 0.5) * 5;
        d.z = d.herd.anchorZ + (Math.random() - 0.5) * 5;
        d.y = terrainH(d.x, d.z);
        d.carcass = null;
      }
      continue;
    }

    if (d.spawned) {
      for (let wi = 0; wi < projectileWieners.length; wi++) {
        const w = projectileWieners[wi];
        if (w.deerHit) continue;
        const wdx = w.x - d.x, wdz = w.z - d.z;
        if (wdx * wdx + wdz * wdz < 0.85 && Math.abs(w.y - (d.y + 0.8)) < 1.2) {
          w.deerHit = 1;
          damageWildlife(d, RIGHT_WEAPONS.hotdog_shooter.damage, Math.atan2(w.vx || 0, w.vz || 1));
          break;
        }
      }
    }

    if (!d.spawned) continue;

    let threatDistSq = Infinity;
    let threatX = 0, threatZ = 0;

    if (distSqToPlayer < 22.0 * 22.0 && Math.abs(tgt.y - d.y) < 6.0) {
      threatDistSq = distSqToPlayer;
      threatX = tgt.x;
      threatZ = tgt.z;
    }
    for (let bi = 0; bi < bears.length; bi++) {
      const b = bears[bi];
      if (b.state === 'dead') continue;
      const bdx = b.x - d.x, bdz = b.z - d.z;
      const bdSq = bdx * bdx + bdz * bdz;
      if (bdSq < 22.0 * 22.0 && bdSq < threatDistSq) {
        threatDistSq = bdSq;
        threatX = b.x;
        threatZ = b.z;
      }
    }

    const herd = d.herd;
    const hasThreat = threatDistSq < 22.0 * 22.0;
    if (hasThreat) {
      d.state = 'flee';
      d.stateTimer = 4.5;
      herd.spookTimer = 4.5;
      herd.threatX = threatX;
      herd.threatZ = threatZ;
    } else if (herd.spookTimer > 0 && d.state !== 'flee') {
      d.state = 'flee';
      d.stateTimer = herd.spookTimer;
      threatX = herd.threatX;
      threatZ = herd.threatZ;
    }

    let moveSpeed = 0;

    if (d.state === 'flee') {
      d.stateTimer -= dt;
      const awayX = d.x - (hasThreat ? threatX : herd.threatX);
      const awayZ = d.z - (hasThreat ? threatZ : herd.threatZ);
      let fleeYaw = Math.atan2(awayX, awayZ);

      const hdx = herd.homeX - d.x, hdz = herd.homeZ - d.z;
      const homeDist = Math.hypot(hdx, hdz);
      if (homeDist > 55) {
        const toHomeYaw = Math.atan2(hdx, hdz);
        fleeYaw = Math.atan2(
          Math.sin(fleeYaw) * 0.45 + Math.sin(toHomeYaw) * 0.55,
          Math.cos(fleeYaw) * 0.45 + Math.cos(toHomeYaw) * 0.55
        );
      }

      moveSpeed = d.variant === 'fawn' ? 6.8 : 7.5;
      steerAnimalStep(d, fleeYaw, moveSpeed, dt, DEER_ZONE.minH, DEER_ZONE.maxH + 3.0, 0.62);

      if (d.stateTimer <= 0 && threatDistSq >= 24.0 * 24.0) {
        d.state = 'graze';
        d.stateTimer = 3.0 + Math.random() * 4.0;
        herd.anchorX = d.x;
        herd.anchorZ = d.z;
      }
    } else {
      const toAnchorX = herd.anchorX - d.x;
      const toAnchorZ = herd.anchorZ - d.z;
      const distAnchor = Math.hypot(toAnchorX, toAnchorZ);

      let sepX = 0, sepZ = 0;
      for (let m = 0; m < herd.members.length; m++) {
        const mate = herd.members[m];
        if (mate === d || mate.state === 'dead') continue;
        const sx = d.x - mate.x, sz = d.z - mate.z;
        const sd2 = sx * sx + sz * sz;
        if (sd2 > 0.0001 && sd2 < 4.84) {
          const sd = Math.sqrt(sd2);
          sepX += (sx / sd) * (2.2 - sd);
          sepZ += (sz / sd) * (2.2 - sd);
        }
      }

      d.stateTimer -= dt;
      if (distAnchor > 9.5) {
        d.state = 'move';
        d.goalX = herd.anchorX + (Math.random() - 0.5) * 5;
        d.goalZ = herd.anchorZ + (Math.random() - 0.5) * 5;
        d.stateTimer = 3.5;
      } else if (d.stateTimer <= 0) {
        if (d.state === 'graze') {
          d.state = 'move';
          d.stateTimer = 2.2 + Math.random() * 3.0;
          const ang = Math.random() * Math.PI * 2;
          const rad = 1.5 + Math.random() * 5.5;
          d.goalX = herd.anchorX + Math.cos(ang) * rad;
          d.goalZ = herd.anchorZ + Math.sin(ang) * rad;
        } else {
          d.state = 'graze';
          d.stateTimer = 3.5 + Math.random() * 5.0;
        }
      }

      if (d.state === 'move' || Math.hypot(sepX, sepZ) > 0.35) {
        const gx = (d.goalX - d.x) + sepX * 2.2;
        const gz = (d.goalZ - d.z) + sepZ * 2.2;
        if (Math.hypot(gx, gz) > 0.55) {
          moveSpeed = 1.65;
          steerAnimalStep(d, Math.atan2(gx, gz), moveSpeed, dt, DEER_ZONE.minH, DEER_ZONE.maxH, 0.48);
        } else {
          d.state = 'graze';
          d.stateTimer = 3.0 + Math.random() * 4.0;
        }
      }
    }

    animateQuadruped(d, moveSpeed, dt, elapsed);
    alignAnimalToTerrain(d, dt);
    syncKinematicCapsule(d, 0.36, 0.28, d.y + 0.64);
    checkVehicleStrike(d.x, d.y, d.z, 0.42, d, dt, (spd, impactYaw) => {
      damageWildlife(d, Math.round(spd * 8), impactYaw);
    });
  }

  updateCarcassPrompt();

  for (let i = 0; i < bears.length; i++) {
    const b = bears[i];
    const { tgt, dist: distToPlayer, distSq: distSqToPlayer } = nearestTo(b.x, b.z, targets);

    if (!b.spawned && b.state !== 'dead' && distSqToPlayer < SPAWN_DIST * SPAWN_DIST) {
      b.y = rapierGroundY(b.x, b.z, terrainH(b.x, b.z), () => terrainH(b.x, b.z));
      if (!Number.isFinite(b.y)) b.y = 8.0;
      b.mesh = buildBearMesh({ id: b.id, variant: b.variant, scale: b.scale });
      worldRoot.add(b.mesh);
      b.spawned = true;
      alignAnimalToTerrain(b, 1);
    } else if (b.spawned && distSqToPlayer > DESPAWN_DIST * DESPAWN_DIST) {
      despawnAnimal(b);
      continue;
    }

    if (b.state === 'dead') {
      b.deadTimer -= dt;
      if (b.spawned) alignAnimalToTerrain(b, dt);

      if (b.deadTimer <= 0 && !b.carcass) {
        b.carcass = createCarcass(b);
        b.spawned = false;
      }

      if (b.carcass && (b.carcass.collected || b.carcass.despawnTimer <= 0)) {
        b.state = 'roam';
        b.hp = b.maxHp;
        b.agitation = 0;
        b.extraPitch = 0;
        b.extraRoll = 0;
        b.x = b.homeX;
        b.z = b.homeZ;
        b.y = terrainH(b.x, b.z);
        b.carcass = null;
      }
      continue;
    }

    if (b.spawned) {
      for (let wi = 0; wi < projectileWieners.length; wi++) {
        const w = projectileWieners[wi];
        if (w.bearHit) continue;
        const wdx = w.x - b.x, wdz = w.z - b.z;
        if (wdx * wdx + wdz * wdz < 1.1 && Math.abs(w.y - (b.y + 0.9)) < 1.4) {
          w.bearHit = 1;
          damageWildlife(b, RIGHT_WEAPONS.hotdog_shooter.damage, Math.atan2(w.vx || 0, w.vz || 1));
          break;
        }
      }
    }

    if (!b.spawned) continue;

    if (b.attackCooldown > 0) b.attackCooldown -= dt;
    if (b.ignoreCool > 0) b.ignoreCool -= dt;
    if (b.warnFeedCool > 0) b.warnFeedCool -= dt;
    if (b.huntCooldown > 0) b.huntCooldown -= dt;
    if (b.stunTimer > 0) {
      b.stunTimer -= dt;
      alignAnimalToTerrain(b, dt);
      continue;
    }

    const homeDist = Math.hypot(b.x - b.homeX, b.z - b.homeZ);

    if (homeDist > 66 && b.state !== 'leash') {
      b.state = 'leash';
      b.agitation = 0;
      b.targetDeer = null;
      if (tgt.local && distToPlayer < 35) {
        pushFeed(`${b.name} BROKE OFF AND RETURNED TO ITS TERRITORY.`, 'border-l-slate-400');
      }
    }

    const playerInRange = !meteorDrop.active && distToPlayer < 18.0 && Math.abs(tgt.y - b.y) < 5.5;
    if (playerInRange && b.state !== 'leash') {
      const crouched = !!tgt.crouching;
      const pSpeed = tgt.local ? _trackedPlayerSpeed : 1.5;
      const airPunching = tgt.local && player.attackTimer > 0;

      if (airPunching) {
        b.agitation = Math.min(1.0, b.agitation + dt * 1.45);
        b.ignoreCool = 0;
      } else if (crouched && pSpeed < 0.45) {
        b.agitation = Math.max(0, b.agitation - dt * 0.45);
        if (b.state === 'warn' && b.agitation <= 0.08) {
          b.state = 'roam';
          b.ignoreCool = 8.0;
          if (tgt.local) {
            pushFeed(`${b.name} LOST INTEREST AND IGNORED YOU.`, 'border-l-emerald-400');
          }
        }
      } else if (crouched) {
        const moveAg = Math.max(0, (pSpeed - 0.5) * 0.22) + (distToPlayer < 6.5 ? 0.18 : 0);
        b.agitation = Math.min(1.0, b.agitation + moveAg * dt);
      } else {
        const closeFactor = distToPlayer < 8.5 ? 0.45 : 0.22;
        const motionFactor = pSpeed * 0.16;
        b.agitation = Math.min(1.0, b.agitation + (closeFactor + motionFactor) * dt);
      }

      if (b.agitation >= 1.0 && b.state !== 'chase') {
        b.state = 'chase';
        b.targetDeer = null;
        if (tgt.local) {
          pushFeed(`${b.name} BECAME AGITATED AND ATTACKED!`, 'border-l-rose-500');
        }
      } else if (b.state !== 'chase' && b.ignoreCool <= 0 && b.agitation > 0.14) {
        b.state = 'warn';
        b.targetDeer = null;
        if (tgt.local && b.warnFeedCool <= 0) {
          b.warnFeedCool = 9.0;
          pushFeed(`${b.name} SPOTTED YOU! CROUCH [C] AND STAY STILL SO IT IGNORES YOU.`, 'border-l-amber-400');
        }
      }
    } else if (b.state === 'warn' && !playerInRange) {
      b.agitation = Math.max(0, b.agitation - dt * 0.35);
      if (b.agitation <= 0.05) b.state = 'roam';
    } else if (b.state === 'chase' && (distToPlayer > 28.0 || Math.abs(tgt.y - b.y) > 7.5)) {
      b.state = 'roam';
      b.agitation = 0.2;
    }

    let moveSpeed = 0;

    if (b.state === 'leash') {
      const toHomeYaw = Math.atan2(b.homeX - b.x, b.homeZ - b.z);
      moveSpeed = 4.6;
      steerAnimalStep(b, toHomeYaw, moveSpeed, dt, BEAR_ZONE.minH - 1.5, BEAR_ZONE.maxH);
      if (homeDist < 16.0) b.state = 'roam';

    } else if (b.state === 'chase') {
      const dx = tgt.x - b.x, dz = tgt.z - b.z;
      const d = Math.hypot(dx, dz);
      const chaseYaw = Math.atan2(dx, dz);
      if (d > 2.05) {
        moveSpeed = 6.3;
        steerAnimalStep(b, chaseYaw, moveSpeed, dt, BEAR_ZONE.minH - 2.0, BEAR_ZONE.maxH);
      } else {
        b.yaw = chaseYaw;
        if (b.attackCooldown <= 0 && !tgt.inCar) {
          b.attackCooldown = 1.25;
          sfx.swing(npcPosition(b));
          if (tgt.local) hooks.applyPlayerDamage(18, b.name);
          else hooks.mpHitPlayer(tgt.id, 18, b.name);
        }
      }

    } else if (b.state === 'warn') {
      const dx = tgt.x - b.x, dz = tgt.z - b.z;
      const wantYaw = Math.atan2(dx, dz);
      let dy = wantYaw - b.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      b.yaw += Math.max(-2.5 * dt, Math.min(2.5 * dt, dy));

    } else if (b.state === 'hunt_deer') {
      const target = b.targetDeer;
      if (!target || target.state === 'dead' || homeDist > 60) {
        b.state = 'roam';
        b.targetDeer = null;
        b.huntCooldown = 25;
      } else {
        const dx = target.x - b.x, dz = target.z - b.z;
        const d = Math.hypot(dx, dz);
        const huntYaw = Math.atan2(dx, dz);
        if (d > 1.85) {
          moveSpeed = 6.1;
          steerAnimalStep(b, huntYaw, moveSpeed, dt, 1.0, BEAR_ZONE.maxH);
        } else {
          target.state = 'dead';
          target.deadTimer = 45 + Math.random() * 25;
          target.extraRoll = Math.PI / 2;
          removeRapierEntity(target);
          spawnParticles(target.x, target.y + 0.6, target.z, 0xb91c1c, 9, 4.5);
          b.state = 'eat_deer';
          b.eatTimer = 6.5;
          b.huntCooldown = 55 + Math.random() * 35;
          if (tgt.local && distToPlayer < 45) {
            pushFeed(`${b.name} CAUGHT A DEER AND IS FEEDING!`, 'border-l-amber-500');
          }
        }
      }

    } else if (b.state === 'eat_deer') {
      b.eatTimer -= dt;
      if (Math.random() < dt * 2.2) {
        spawnParticles(b.x + Math.sin(b.yaw) * 0.9, b.y + 0.35, b.z + Math.cos(b.yaw) * 0.9, 0x991b1b, 2, 1.8);
      }
      if (b.eatTimer <= 0) {
        b.state = 'roam';
        b.targetDeer = null;
      }

    } else {
      b.agitation = Math.max(0, b.agitation - dt * 0.25);

      if (b.huntCooldown <= 0 && (!playerInRange || b.ignoreCool > 0)) {
        let bestDeer = null, bestD = 36.0;
        for (let di = 0; di < deer.length; di++) {
          const cand = deer[di];
          if (!cand.spawned || cand.state === 'dead') continue;
          const dd = Math.hypot(cand.x - b.x, cand.z - b.z);
          if (dd < bestD && Math.hypot(cand.x - b.homeX, cand.z - b.homeZ) < 55) {
            bestD = dd;
            bestDeer = cand;
          }
        }
        if (bestDeer) {
          b.state = 'hunt_deer';
          b.targetDeer = bestDeer;
        } else {
          b.huntCooldown = 14 + Math.random() * 12;
        }
      }

      if (b.state === 'roam') {
        b.turnTimer -= dt;
        const distToGoal = Math.hypot(b.wanderX - b.x, b.wanderZ - b.z);
        if (b.turnTimer <= 0 || distToGoal < 2.2) {
          b.turnTimer = 4.5 + Math.random() * 5.5;
          for (let tries = 0; tries < 8; tries++) {
            const a = Math.random() * Math.PI * 2;
            const r = 6 + Math.random() * 24;
            const wx = b.homeX + Math.cos(a) * r;
            const wz = b.homeZ + Math.sin(a) * r;
            const wh = terrainH(wx, wz);
            if (Number.isFinite(wh) && wh >= BEAR_ZONE.minH && wh <= BEAR_ZONE.maxH && !wildlifeBlocked(wx, wz, 0.8)) {
              b.wanderX = wx;
              b.wanderZ = wz;
              break;
            }
          }
        }
        moveSpeed = 1.55;
        const roamYaw = Math.atan2(b.wanderX - b.x, b.wanderZ - b.z);
        steerAnimalStep(b, roamYaw, moveSpeed, dt, BEAR_ZONE.minH - 1.0, BEAR_ZONE.maxH);
      }
    }

    animateQuadruped(b, moveSpeed, dt, elapsed);
    alignAnimalToTerrain(b, dt);
    syncKinematicCapsule(b, 0.55, 0.35, b.y + 0.90);
    checkVehicleStrike(b.x, b.y, b.z, 0.62, b, dt, (spd, impactYaw) => {
      damageWildlife(b, Math.round(spd * 9), impactYaw);
    });
  }
}

let _carcassPromptBound = false;
let _carcassPromptEl = null;
function bindCarcassPrompt() {
  if (_carcassPromptBound) return;
  _carcassPromptBound = true;
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyF' || e.repeat) return;
    const tag = e.target && e.target.tagName;
    if (tag && /INPUT|TEXTAREA|SELECT/.test(tag)) return;
    if (gameState.screen !== 'playing') return;
    if (gameState.inCar || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen) return;

    let best = null, bestDist = 2.5 * 2.5;
    for (const c of carcasses) {
      if (c.collected) continue;
      const dx = c.x - player.x, dz = c.z - player.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDist && Math.abs(player.y - c.y) < 2) {
        bestDist = d2;
        best = c;
      }
    }

    if (best) {
      e.preventDefault();
      e.stopPropagation();
      collectCarcass(best);
    }
  }, true);
}
bindCarcassPrompt();

function updateCarcassPrompt() {
  if (gameState.screen !== 'playing' || gameState.inCar || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen) {
    if (_carcassPromptEl) _carcassPromptEl.style.display = 'none';
    return;
  }

  let best = null, bestDist = 3.5 * 3.5;
  for (const c of carcasses) {
    if (c.collected) continue;
    const dx = c.x - player.x, dz = c.z - player.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestDist && Math.abs(player.y - c.y) < 2) {
      bestDist = d2;
      best = c;
    }
  }

  if (best) {
    if (!_carcassPromptEl) {
      _carcassPromptEl = document.createElement('div');
      _carcassPromptEl.style.cssText = 'position:fixed;left:50%;bottom:140px;transform:translateX(-50%);z-index:25;pointer-events:none;padding:8px 16px;border-radius:0;border-left:3px solid rgba(16,185,129,.9);color:#10b981;font:700 12px Rajdhani,Inter,sans-serif;letter-spacing:.08em;text-transform:uppercase';
      _carcassPromptEl.className = 'glass-panel-glossy';   // frosted glass; green accent stays semantic
      document.body.appendChild(_carcassPromptEl);
    }
    const animalName = best.kind === 'bear' ? (best.variant === 'black' ? 'BLACK BEAR' : 'GRIZZLY BEAR') : (best.variant === 'buck' ? 'WHITETAIL BUCK' : best.variant === 'fawn' ? 'DEER FAWN' : 'WHITETAIL DOE');
    _carcassPromptEl.textContent = `[F] COLLECT ${animalName.toUpperCase()}`;
    _carcassPromptEl.style.display = 'block';
  } else if (_carcassPromptEl) {
    _carcassPromptEl.style.display = 'none';
  }
}

function collectCarcass(carcass) {
  if (carcass.collected) return;
  carcass.collected = true;

  if (carcass.kind === 'bear') {
    addLeftItemToBag('bear_meat', 4);
    addLeftItemToBag('bear_hide', 1);
    pushFeed('COLLECTED: 4x BEAR MEAT, 1x BEAR HIDE', 'border-l-emerald-400');
  } else if (carcass.kind === 'deer') {
    addLeftItemToBag('deer_meat', 2);
    addLeftItemToBag('deer_hide', 1);
    pushFeed('COLLECTED: 2x DEER MEAT, 1x DEER HIDE', 'border-l-emerald-400');
  }

  sfx.pickup(carcass.mesh.position);
  flashEdge('rgba(16, 185, 129, 0.35)');
  hooks.updateHUD();

  worldRoot.remove(carcass.mesh);
  freeGeo(carcass.mesh);
  const idx = carcasses.indexOf(carcass);
  if (idx !== -1) carcasses.splice(idx, 1);

  hooks.mpWorldEvent({ t: 'carcass_collected', kind: carcass.kind });
}

function tigerBlast(position) {
  for (const a of tigers) {
    const d=Math.hypot(a.x-position.x,a.y-position.y,a.z-position.z);
    if (d<9) damageWildlife(a,Math.round(220*(1-d/9)),0);
  }
}

Object.assign(hooks, { damageNpc, damageWildlife, tigerBlast, collectCarcass });

export const pigeons = [];
hooks.pigeons = pigeons;
const PIGEON_SPAWN_ZONES = [
  { minX: -100, maxX: 100, minZ: -100, maxZ: 50, count: 8 },
  { minX: -150, maxX: 150, minZ: 350, maxZ: 500, count: 6 },
  { minX: -220, maxX: -100, minZ: 450, maxZ: 680, count: 5 },
  { minX: 180, maxX: 450, minZ: 480, maxZ: 700, count: 4 },
  { minX: -250, maxX: -130, minZ: 450, maxZ: 680, count: 4 },
  { minX: -120, maxX: 50, minZ: 720, maxZ: 850, count: 3 }
];

let _pigeonsInitialized = false;
function ensurePigeonsInit() {
  if (_pigeonsInitialized) return;
  _pigeonsInitialized = true;

  for (const zone of PIGEON_SPAWN_ZONES) {
    for (let i = 0; i < zone.count; i++) {
      const x = zone.minX + Math.random() * (zone.maxX - zone.minX);
      const z = zone.minZ + Math.random() * (zone.maxZ - zone.minZ);
      const y = terrainH(x, z) + 8 + Math.random() * 12;

      if (!Number.isFinite(y)) continue;

      pigeons.push({
        id: pigeons.length,
        x, y, z,
        homeX: x,
        homeZ: z,
        homeY: y,
        yaw: Math.random() * Math.PI * 2,
        pitch: (Math.random() - 0.5) * 0.3,
        state: 'circle',
        stateTimer: Math.random() * 10,
        circleRadius: 15 + Math.random() * 25,
        circleCenterX: x,
        circleCenterZ: z,
        circleAngle: Math.random() * Math.PI * 2,
        wingPhase: Math.random() * Math.PI * 2,
        mesh: null,
        spawned: false,
        landTargetX: 0,
        landTargetZ: 0,
        landTargetY: 0
      });
    }
  }
}

function buildPigeonMesh() {
  const group = new THREE.Group();

  const bodyMat = cachedStd(0x888888, { roughness: 0.7, metalness: 0.05 });
  const body = new THREE.Mesh(sharedSphereGeo(0.12, 6, 5), bodyMat);
  body.scale.set(1.2, 0.8, 1.5);
  body.position.y = 0.05;
  body.castShadow = true;
  group.add(body);

  const head = new THREE.Mesh(sharedSphereGeo(0.06, 5, 4), bodyMat);
  head.position.set(0, 0.08, 0.14);
  group.add(head);

  const beakMat = cachedStd(0xccaa66, { roughness: 0.6 });
  const beak = new THREE.Mesh(sharedCylGeo(0.015, 0.005, 0.05, 5), beakMat);
  beak.rotation.x = -Math.PI / 2;
  beak.position.set(0, 0.06, 0.19);
  group.add(beak);

  const eyeMat = cachedStd(0x111111, { roughness: 0.2 });
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(sharedSphereGeo(0.012, 4, 3), eyeMat);
    eye.position.set(side * 0.025, 0.095, 0.16);
    group.add(eye);
  }

  const wingMat = cachedStd(0x666666, { roughness: 0.7, metalness: 0.05, side: THREE.DoubleSide });
  const wingGeo = new THREE.PlaneGeometry(0.35, 0.12);
  wingGeo.translate(0.2, 0, 0);

  const wingL = new THREE.Mesh(wingGeo, wingMat);
  wingL.position.set(-0.1, 0.05, 0);
  wingL.rotation.y = Math.PI / 2;
  group.add(wingL);

  const wingR = new THREE.Mesh(wingGeo, wingMat);
  wingR.position.set(0.1, 0.05, 0);
  wingR.rotation.y = -Math.PI / 2;
  group.add(wingR);

  const tail = new THREE.Mesh(sharedCylGeo(0.05, 0.01, 0.08, 5), bodyMat);
  tail.rotation.x = Math.PI / 2;
  tail.position.set(0, 0.02, -0.14);
  group.add(tail);

  group.userData = { wingL, wingR, body, head, tail };
  return group;
}

function updatePigeons(dt, elapsed) {
  ensurePigeonsInit();

  const targets = fillTargets('all');
  const localTgt = targets[0];

  for (let i = 0; i < pigeons.length; i++) {
    const p = pigeons[i];
    const distSqToPlayer = localTgt ? (p.x - localTgt.x) * (p.x - localTgt.x) + (p.z - localTgt.z) * (p.z - localTgt.z) : Infinity;
    const distToPlayer = Math.sqrt(distSqToPlayer);

    if (!p.spawned && distSqToPlayer < 140 * 140) {
      p.mesh = buildPigeonMesh();
      p.mesh.position.set(p.x, p.y, p.z);
      worldRoot.add(p.mesh);
      p.spawned = true;
    } else if (p.spawned && distSqToPlayer > 180 * 180) {
      if (p.mesh) {
        worldRoot.remove(p.mesh);
        freeGeo(p.mesh);
        p.mesh = null;
      }
      p.spawned = false;
      continue;
    }

    if (!p.spawned) continue;

    p.wingPhase += dt * 18;
    const wingFlap = Math.sin(p.wingPhase) * 0.8;
    if (p.mesh && p.mesh.userData.wingL) {
      p.mesh.userData.wingL.rotation.x = wingFlap;
      p.mesh.userData.wingR.rotation.x = -wingFlap;
    }

    p.stateTimer -= dt;

    if (p.state === 'circle') {
      p.circleAngle += dt * (0.4 + Math.random() * 0.2);
      const targetX = p.circleCenterX + Math.cos(p.circleAngle) * p.circleRadius;
      const targetZ = p.circleCenterZ + Math.sin(p.circleAngle) * p.circleRadius;
      const targetY = p.homeY + Math.sin(elapsed * 0.7 + p.id) * 2;

      const dx = targetX - p.x;
      const dz = targetZ - p.z;
      const dy = targetY - p.y;
      const dist = Math.hypot(dx, dz);

      if (dist > 0.5) {
        p.yaw = Math.atan2(dx, dz);
        p.pitch = Math.atan2(-dy, dist) * 0.5;
        const speed = 6 + Math.random() * 3;
        p.x += Math.sin(p.yaw) * speed * dt;
        p.z += Math.cos(p.yaw) * speed * dt;
        p.y += dy * dt * 2;
      }

      if (p.stateTimer <= 0 && Math.random() < 0.02) {
        for (let tries = 0; tries < 5; tries++) {
          const ang = Math.random() * Math.PI * 2;
          const rad = 5 + Math.random() * 15;
          const lx = p.circleCenterX + Math.cos(ang) * rad;
          const lz = p.circleCenterZ + Math.sin(ang) * rad;
          const ly = rapierGroundY(lx, lz, terrainH(lx, lz), () => terrainH(lx, lz));
          if (Number.isFinite(ly) && ly > 0.5 && terrainSlopeGradient(lx, lz, 1.5) < 0.3) {
            p.state = 'land';
            p.landTargetX = lx;
            p.landTargetZ = lz;
            p.landTargetY = ly + 0.05;
            p.stateTimer = 3 + Math.random() * 5;
            break;
          }
        }
        if (p.state === 'circle') p.stateTimer = 5 + Math.random() * 10;
      }

    } else if (p.state === 'land') {
      const dx = p.landTargetX - p.x;
      const dz = p.landTargetZ - p.z;
      const dy = p.landTargetY - p.y;
      const dist = Math.hypot(dx, dz);

      if (dist > 0.3 || Math.abs(dy) > 0.2) {
        p.yaw = Math.atan2(dx, dz);
        p.pitch = Math.atan2(-dy, Math.max(0.1, dist));
        const speed = 4;
        p.x += Math.sin(p.yaw) * speed * dt;
        p.z += Math.cos(p.yaw) * speed * dt;
        p.y += dy * dt * 3;
      } else {
        p.state = 'peck';
        p.stateTimer = 4 + Math.random() * 6;
        p.pitch = 0;
        p.y = p.landTargetY;
      }

    } else if (p.state === 'peck') {
      p.y = p.landTargetY;
      p.yaw += (Math.random() - 0.5) * dt * 2;
      p.mesh.userData.head.rotation.y = Math.sin(elapsed * 3 + p.id) * 0.5;

      if (distToPlayer < 4 && localTgt && !localTgt.crouching) {
        p.state = 'takeoff';
        p.stateTimer = 2;
      } else if (p.stateTimer <= 0) {
        p.state = 'takeoff';
        p.stateTimer = 2;
      }

    } else if (p.state === 'takeoff') {
      p.y += dt * 8;
      p.pitch = -0.5;
      const speed = 10;
      p.x += Math.sin(p.yaw) * speed * dt;
      p.z += Math.cos(p.yaw) * speed * dt;

      if (p.y > p.homeY + 5 || p.stateTimer <= 0) {
        p.state = 'circle';
        p.circleCenterX = p.x;
        p.circleCenterZ = p.z;
        p.homeY = p.y;
        p.stateTimer = 8 + Math.random() * 12;
      }
    }

    if (p.mesh) {
      p.mesh.position.set(p.x, p.y, p.z);
      p.mesh.rotation.order = 'YXZ';
      p.mesh.rotation.y = p.yaw;
      p.mesh.rotation.x = p.pitch;
      p.mesh.rotation.z = Math.sin(elapsed * 2 + p.id) * 0.1;
    }
  }
}
