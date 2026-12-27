// =============================================================================
// worldSystems/atmosphere.js — BIOME FOG, SNOW, AMBIENT FX
//
// River flow, water tick, lampposts, edge barrier and the streamer are driven
// by worldRuntime.updateWorldFrame — NOT here. This module only owns fog/snow
// and the three streetFX animation handles.
// =============================================================================
import { jungleCover } from '../worldPlan.js';
import * as THREE from 'three';
import { terrainH, AIRFIELD, hooks, biomeAt, enterableZones, gameState, player, pushFeed, rnd } from '../state.js';
import { camera, scene, worldRoot } from '../engine.js';
import { getWaterHeightAt } from '../water.js';
import { getNearestDoor } from '../doors.js';
import { streetFX, setStreetExposure } from '../worldObjects/street.js';
import { kingpinFactory } from '../worldGenCities.js';

export const bio = { canopy:0, base: null, snow: null, last: 'city', groundDensity: 0.00096 };
export const bioC = {};

let cfg = {
  fog: {
    alpine: [0xdbe9f4, 0.0021], woods: [0x9ccaa6, 0.00144],
    cove: [0xaee2f4, 0.00072], jungle: [0x2d5a27, 0.0018], defaultDensity: 0.00096
  },
  snowCount: 420,
  feeds: {}
};

const coldForestFog = new THREE.Color(0xb9c9d4);
const fogTargetColor = new THREE.Color();
const smooth01 = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const indoorLights = [0, 1].map((i) => {
  const light = new THREE.PointLight(0xffe6bf, 0, 12, 2);
  light.name = `IndoorWarmFill${i}`;
  light.userData.persistentFX = true;
  light.userData.studioSelectable = false;
  worldRoot.add(light);
  return light;
});
const DUST_COUNT = 96;
const dustVelocity = new Float32Array(DUST_COUNT * 3);
let indoorDust = null;
let indoorZone = null;

function makeIndoorDust() {
  const positions = new Float32Array(DUST_COUNT * 3);
  for (let i = 0; i < DUST_COUNT; i++) {
    const j = i * 3;
    positions[j] = (Math.random() - 0.5) * 8;
    positions[j + 1] = Math.random() * 3.5;
    positions[j + 2] = (Math.random() - 0.5) * 8;
    dustVelocity[j] = (Math.random() - 0.5) * 0.035;
    dustVelocity[j + 1] = (Math.random() - 0.5) * 0.024;
    dustVelocity[j + 2] = (Math.random() - 0.5) * 0.035;
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(8, 8, 0, 8, 8, 8);
  gradient.addColorStop(0, 'rgba(255,255,255,0.9)');
  gradient.addColorStop(0.45, 'rgba(255,255,255,0.45)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 16, 16);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  indoorDust = new THREE.Points(geometry, new THREE.PointsMaterial({
    color: 0xe7d7bb, map: texture, size: 0.045, transparent: true,
    opacity: 0.19, depthWrite: false, sizeAttenuation: true
  }));
  indoorDust.frustumCulled = false;
  indoorDust.renderOrder = 1;
  indoorDust.userData.persistentFX = true;
  indoorDust.userData.studioSelectable = false;
  indoorDust.visible = false;
  worldRoot.add(indoorDust);
}

function roomForPlayer() {
  if (gameState.inCar || player.y < -1 || player.y >= 12) {
    indoorZone = null;
    return null;
  }
  if (indoorZone && player.x >= indoorZone.minX && player.x <= indoorZone.maxX &&
      player.z >= indoorZone.minZ && player.z <= indoorZone.maxZ) return indoorZone;
  indoorZone = null;
  for (const zone of enterableZones) {
    if (player.x >= zone.minX && player.x <= zone.maxX && player.z >= zone.minZ && player.z <= zone.maxZ) {
      indoorZone = zone;
      break;
    }
  }
  return indoorZone;
}

// Reuse the same two shader slots in every building. Fixtures stay fixed in
// world space, with the pair bracketing the viewer in long halls.
const entrance = new THREE.Box3(
  new THREE.Vector3(AIRFIELD.hangerX1 - 2, AIRFIELD.y, AIRFIELD.rz - 13),
  new THREE.Vector3(AIRFIELD.hangerX1, AIRFIELD.y + 11, AIRFIELD.rz + 13)
);
const sight = new THREE.Frustum(), projection = new THREE.Matrix4();
const roomBounds = new THREE.Box3();
const doorRooms = new WeakMap();

// Only consider an adjacent room while looking through an open doorway.
// The door system already maintains a short list of nearby openings.
function visibleDoorRoom() {
  const door = getNearestDoor();
  if (!door || door.angle < 0.08) return null;
  const { x, y, z, hx, hz, h } = door;
  roomBounds.min.set(x - hx, y, z - hz);
  roomBounds.max.set(x + hx, y + h, z + hz);
  sight.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  if (!sight.intersectsBox(roomBounds)) return null;
  if (!doorRooms.has(door)) {
    const match = enterableZones.find(zone =>
      x >= zone.minX - 0.65 && x <= zone.maxX + 0.65 &&
      z >= zone.minZ - 0.65 && z <= zone.maxZ + 0.65);
    doorRooms.set(door, match ?? null);
  }
  return doorRooms.get(door);
}

function illuminate(index, x, y, z, color, power, range) {
  const light = indoorLights[index];
  light.position.set(x, y, z);
  light.color.setHex(color);
  light.distance = range;
  light.intensity = power;
}

export function updateIndoorLights(night) {
  const p = camera.position;
  for (const light of indoorLights) light.intensity = 0;
  setStreetExposure(1);
  if (kingpinFactory) {
    const {at, w, d, y} = kingpinFactory;
    const inset = Math.min(w / 2 - Math.abs(p.x - at[0]), d / 2 - Math.abs(p.z - at[1]));
    if (inset > -1 && p.y >= y - 0.5 && p.y < y + 5) {
      setStreetExposure(1 - smooth01(0, 2.5, inset));
      if (gameState.factoryBlackout || hooks.gridDown?.(at[0], at[1])) return;
      const firstZ = at[1] - d / 2 + 4;
      const last = Math.min(4, Math.floor((d - 5) / 5));
      const t = THREE.MathUtils.clamp((p.z - firstZ) / 5, 0, last);
      const base = Math.max(0, Math.min(Math.floor(t), last - 1));
      for (let i = 0; i < 2 && base + i <= last; i++) {
        const fade = 1 - smooth01(.55, 1, Math.abs(t - base - i));
        illuminate(i, at[0], y + 2.95, firstZ + 5 * (base + i), 0xffc78d,
          12 * fade * smooth01(-1, .5, inset), 8);
      }
      return;
    }
  }
  if (p.y >= AIRFIELD.y - 1 && p.y < AIRFIELD.y + 11 &&
      p.x >= AIRFIELD.hangerX0 && p.x < AIRFIELD.hangerX1 + 45 &&
      p.z >= AIRFIELD.hangerZ0 && p.z <= AIRFIELD.hangerZ1) {
    const approach = p.x - AIRFIELD.hangerX1;
    if (approach > 0) {
      sight.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      if (!sight.intersectsBox(entrance)) return;
    }
    const fade = 1 - smooth01(18, 45, approach);
    illuminate(0, AIRFIELD.spawnX-1, AIRFIELD.y + 9, AIRFIELD.rz, 0xffedcf, 300 * fade, 32);
    illuminate(1, AIRFIELD.spawnX+19, AIRFIELD.y + 8, AIRFIELD.rz, 0xfff3df, 165 * fade, 23);
    return;
  }

  const room = indoorZone || visibleDoorRoom();
  if (!room) return;
  const style = room.lighting;
  if (style && !style.owner.visible) return;
  const { minX, maxX, minZ, maxZ } = room;
  const height = style?.height ?? (3.25 + Math.floor(Math.max(0, player.y - 0.6) / 3.6) * 3.6);
  // Third-person cameras can swing outside the room or look away from it.
  if (p.x < minX || p.x > maxX || p.z < minZ || p.z > maxZ || p.y > height + 1) {
    roomBounds.min.set(minX, 0, minZ);
    roomBounds.max.set(maxX, height + 1, maxZ);
    sight.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    if (!sight.intersectsBox(roomBounds)) return;
  }
  const inset = Math.min(player.x - minX, maxX - player.x, player.z - minZ, maxZ - player.z);
  setStreetExposure(1 - smooth01(0, 2.5, inset));
  if (hooks.gridDown?.(player.x, player.z)) return;
  const w = maxX - minX, d = maxZ - minZ;
  const range = style?.range ?? Math.min(11, 4 + Math.min(w, d) * 0.6);
  const power = (style?.power ?? 9) * (0.78 + 0.36 * night) * (0.4 + 0.6 * smooth01(0, 1.4, inset));
  const alongX = w >= d;
  const length = Math.max(w, d);
  if (length <= 0) return;
  const count = Math.max(2, Math.ceil(length / (range * 0.75)));
  const step = length / count;
  const coord = THREE.MathUtils.clamp((alongX ? player.x - minX : player.z - minZ) / step - 0.5, 0, count - 1);
  const first = THREE.MathUtils.clamp(Math.floor(coord), 0, count - 2);
  for (let i = 0; i < 2; i++) {
    const index = first + i;
    const offset = (index + 0.5) * step;
    const x = minX + (alongX ? offset : w * 0.5);
    const z = minZ + (alongX ? d * 0.5 : offset);
    const fade = count === 2 ? 1 : 1 - smooth01(0.55, 1, Math.abs(coord - index));
    illuminate(i, x, height, z, style?.color ?? (index % 2 ? 0xffebcd : 0xffd7a6), power * fade, range);
  }
}

function updateIndoorAmbience(dt, elapsed) {
  const room = roomForPlayer();
  if (!room) {
    if (indoorDust) indoorDust.visible = false;
    return;
  }
  if (!indoorDust) makeIndoorDust();
  indoorDust.visible = true;
  indoorDust.position.set(player.x, player.y + 0.15, player.z);
  const positions = indoorDust.geometry.attributes.position.array;
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] += dustVelocity[i] * dt + Math.sin(elapsed * 0.7 + i) * 0.0004;
    positions[i + 1] += dustVelocity[i + 1] * dt;
    positions[i + 2] += dustVelocity[i + 2] * dt + Math.cos(elapsed * 0.6 + i) * 0.0004;
    if (positions[i] < -4) positions[i] = 4;
    else if (positions[i] > 4) positions[i] = -4;
    if (positions[i + 1] < 0) positions[i + 1] = 3.5;
    else if (positions[i + 1] > 3.5) positions[i + 1] = 0;
    if (positions[i + 2] < -4) positions[i + 2] = 4;
    else if (positions[i + 2] > 4) positions[i + 2] = -4;
  }
  indoorDust.geometry.attributes.position.needsUpdate = true;
}

export function install({ spec = {} } = {}) {
  cfg = { ...cfg, ...spec, fog: { ...cfg.fog, ...(spec.fog || {}) } };
  bio.base = null;
  bio.last = 'city';
  bio.groundDensity = cfg.fog.defaultDensity ?? 0.00096;
  indoorZone = null;
  if (indoorDust) indoorDust.visible = false;
  for (const light of indoorLights) light.intensity = 0;
}

function makeSnow() {
  const N = cfg.snowCount, pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = (rnd() - 0.5) * 44;
    pos[i * 3 + 1] = rnd() * 16;
    pos[i * 3 + 2] = (rnd() - 0.5) * 44;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  bio.snow = new THREE.Points(geo, new THREE.PointsMaterial({
    color: 0xffffff, size: 0.14, transparent: true, opacity: 0.9
  }));
  bio.snow.frustumCulled = false;
  bio.snow.userData.persistentFX = true;
  worldRoot.add(bio.snow);
}

export function update(dt, elapsed) {
  updateIndoorAmbience(dt, elapsed);
  const b = biomeAt(player.x, player.z);
  const cover = jungleCover(player.x,player.z);
  const aboveFloor = cover ? camera.position.y - terrainH(player.x,player.z) : 0;
  const shade = smooth01(.26,.9,cover)*(1-smooth01(7,27,aboveFloor));
  bio.canopy += (shade-bio.canopy)*(1-Math.exp(-dt*3));
  if (!bio.base && scene.fog) bio.base = new THREE.Color(1, 1, 1);

  const camSurf = getWaterHeightAt(camera.position.x, camera.position.z, elapsed);
  const underwater = camSurf !== null && camera.position.y < camSurf - 0.04;
  if (!underwater && scene.fog && bio.base) {
    const tgt = cfg.fog[b];
    const k = Math.min(1, dt * 1.5);
    const distance = Math.hypot((player.x + 550) / 155, (player.z - 210) / 145);
    const forestWeight = 1 - smooth01(0.55, 1.35, distance);
    // Store a tint relative to neutral daylight. Weather applies it to the
    // current horizon, so moving between biomes cannot reset dusk or rain.
    fogTargetColor.setRGB(1, 1, 1);
    if (Array.isArray(tgt)) {
      const col = bioC[tgt[0]] || (bioC[tgt[0]] = new THREE.Color(tgt[0]));
      fogTargetColor.lerp(col, 0.24);
    }
    fogTargetColor.lerp(coldForestFog, forestWeight * 0.32);
    bio.base.lerp(fogTargetColor, k);
    const baseDensity = Array.isArray(tgt) ? tgt[1] : (cfg.fog.defaultDensity ?? 0.00096);
    const density = baseDensity + (0.0042 - baseDensity) * forestWeight + .0048*bio.canopy;
    // Track the biome's ground-level density here; the altitude pass in
    // shell.js scales this by a height factor so biome fog survives at altitude.
    bio.groundDensity += (density - bio.groundDensity) * k;
    scene.fog.density = bio.groundDensity;
  }

  if (b !== bio.last) {
    bio.last = b;
    if (b !== 'city' && cfg.feeds[b]) pushFeed(cfg.feeds[b], 'border-l-sky-400');
  }

  if (!bio.snow) makeSnow();
  bio.snow.visible = (b === 'alpine' && !indoorZone);
  if (bio.snow.visible) {
    const a = bio.snow.geometry.attributes.position, arr = a.array;
    for (let i = 0; i < arr.length; i += 3) {
      arr[i + 1] -= (1.4 + (i % 5) * 0.35) * dt;
      arr[i] += Math.sin(elapsed + i) * 0.3 * dt;
      if (arr[i + 1] < -2) arr[i + 1] = 14;
    }
    a.needsUpdate = true;
    bio.snow.position.set(player.x, player.y, player.z);
  }

  const f = streetFX.fire;
  if (f) {
    const s = 0.85 + Math.sin(elapsed * 17) * 0.15 + Math.random() * 0.1;
    f.fire.scale.set(s, 0.9 + Math.random() * 0.3, s);
    f.fl.intensity = 1.3 + Math.random() * 0.6;
  }
  const paperFire = streetFX.newspaperFire;
  if (paperFire) {
    const flicker = 0.5 + 0.25 * Math.sin(elapsed * 19) + 0.25 * Math.sin(elapsed * 31);
    paperFire.plume.material.uniforms.clockTime.value = elapsed;
    paperFire.light.intensity = 1.5 + flicker * 1.5;
  }
  const wf = streetFX.waterfall;
  if (wf) {
    wf.fallSheet.material.opacity = 0.62 + Math.sin(elapsed * 9) * 0.1;
    wf.mistPool.scale.setScalar(1 + Math.sin(elapsed * 2.2) * 0.06);
  }
  const wheel = streetFX.wheel;
  if (wheel) {
    wheel.angle += dt * 0.13;
    wheel.group.rotation.z = wheel.angle;
    for (const pod of wheel.pods) pod.rotation.z = -wheel.angle;
  }
}

export function reset() {
  bio.base = null;
  bio.snow = null;
  bio.last = 'city';
  bio.groundDensity = 0.00096;
  indoorZone = null;
  if (indoorDust) indoorDust.visible = false;
  for (const light of indoorLights) light.intensity = 0;
}
export default { install, update, reset, bio, bioC };
