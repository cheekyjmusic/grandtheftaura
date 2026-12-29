// =============================================================================
// worldSystems/nuclear.js — NUCLEAR FACILITY INTERACTIVE SYSTEMS
//
// Handles:
//   1. Vehicle collision breaking/knocking down the chain-link entrance fence
//      (detects player vehicle & world vehicles before bumper contact, purges
//      the gate AABB from all collision lists, and tumbles the gate wings)
//   2. Manual F-key sliding blast doors for the Research & Control Facility
//      (press F near any blast door to toggle open/closed; dynamic AABBs)
//   3. Interactive light controls inside the control room (floodlights + beacons)
//   4. Big Red SCRAM Button → countdown/alarm → meltdown → explosion → wreckage
// =============================================================================
import { aura, player, pushFeed, hooks, worldBoxes } from '../state.js';
import { sfx } from '../audio.js';
import { dist2, getPlacement, reindexAll } from '../worldkit.js';
import * as THREE from 'three';

let facility = null;
let gate = null;
let fencePanels = [];
let fallingPanels = [];
let slidingDoors = [];
let beacons = [];
let floodlights = [];
let bigRedButton = null;
let buttonGlow = null;
let emergencyLights = [];
let steamVents = [];
let consoleScreens = [];
let lightPanel = null;
let floodSwitch = null;
let beaconSwitch = null;
let activeDebris = [];

const prevPositions = new Map();
const _gateWorldPos = new THREE.Vector3();
const _doorWorldPos = new THREE.Vector3();

let alarmActive = false;
let meltdownTriggered = false;
let wreckage = false;
let countdown = 0;
let explosionTime = 0;
let shockwaveActive = false;
let shockwaveRadius = 0;
let lastDoorToggleMs = 0;
let lastFallbackRenderMs = 0;
let keyListenerAttached = false;

const GATE_BREAK_SPEED = 1.5;      // m/s minimum impact speed to bust through gate
const GATE_HEALTH_MAX = 100;
const DOOR_INTERACT_RADIUS = 6.5;  // m max distance to toggle a door with F
const DOOR_SLIDE_SPEED = 2.6;      // open/close speed (0..1 per second)
const EXPLOSION_RADIUS = 125;      // meters
const COUNTDOWN_DURATION = 10;     // seconds

function getPlayerWorldCoords() {
  const p = player || aura.player || {};
  const px = p.x ?? p.pos?.x ?? p.position?.x ?? aura.camera?.position?.x;
  const py = p.y ?? p.pos?.y ?? p.position?.y ?? aura.camera?.position?.y;
  const pz = p.z ?? p.pos?.z ?? p.position?.z ?? aura.camera?.position?.z;
  return [px, py, pz];
}

function resolveFacility() {
  if (aura._nuclearFacility) return aura._nuclearFacility;
  if (hooks._nuclearFacility) return hooks._nuclearFacility;
  const placement = getPlacement('nf/reactor') || getPlacement('nuclear') || getPlacement('nuclear_facility');
  if (placement?.data) return placement.data;
  return null;
}

function onKeyDown(e) {
  if (e.repeat) return;
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;

  if (e.code === 'KeyF' || e.key === 'f' || e.key === 'F') {
    tryInteractDoor();
  }
}

function attachKeyListener() {
  if (keyListenerAttached || typeof window === 'undefined') return;
  window.addEventListener('keydown', onKeyDown);
  keyListenerAttached = true;
}

function detachKeyListener() {
  if (!keyListenerAttached || typeof window === 'undefined') return;
  window.removeEventListener('keydown', onKeyDown);
  keyListenerAttached = false;
}

function bindFacility(data) {
  if (!data) return false;
  facility = data;
  gate = facility.gate;
  fencePanels = facility.fencePanels || [];
  fallingPanels = [];
  slidingDoors = facility.slidingDoors || [];
  beacons = facility.beacons || [];
  floodlights = facility.floodlights || [];
  bigRedButton = facility.controlRoom?.bigRedButton;
  buttonGlow = facility.controlRoom?.buttonGlow;
  emergencyLights = facility.controlRoom?.emergencyLights || [];
  steamVents = facility.steamVents || [];
  consoleScreens = facility.controlRoom?.consoleScreens || [];
  lightPanel = facility.controlRoom?.lightPanel;
  floodSwitch = facility.controlRoom?.floodSwitch;
  beaconSwitch = facility.controlRoom?.beaconSwitch;

  // Ensure doors default to closed manual mode (no proximity auto-open)
  for (const door of slidingDoors) {
    if (typeof door.isOpen !== 'boolean') door.isOpen = false;
    door.manualOpenTimer = 0;
  }

  // Override any proximity-based door runner on the facility object
  facility.stepSlidingDoors = (dt, elapsed) => updateSlidingDoors(dt, elapsed);
  if (facility.interior) {
    facility.interior.onBeforeRender = null;
  }

  // Attach fallback frame ticker to actual door leaf meshes (Three.js only fires
  // onBeforeRender on renderable Mesh objects, not on THREE.Group containers)
  lastFallbackRenderMs = 0;
  const fallbackTick = () => {
    const now = performance.now();
    if (now === lastFallbackRenderMs) return;
    if (now - (facility._lastSystemTickMs || 0) > 40) {
      const dt = lastFallbackRenderMs ? Math.min(0.05, (now - lastFallbackRenderMs) / 1000) : 0.016;
      lastFallbackRenderMs = now;
      updateSlidingDoors(dt, now / 1000);
    }
  };

  for (const door of slidingDoors) {
    const leafMesh = door.leftLeaf?.children?.[0];
    if (leafMesh) leafMesh.onBeforeRender = fallbackTick;
  }

  return true;
}

function install(arg) {
  const spec = arg && arg.spec ? arg.spec : arg;
  activeDebris = [];
  prevPositions.clear();
  attachKeyListener();

  const data = resolveFacility();
  if (data) {
    bindFacility(data);
  }

  if (facility && spec) {
    if (spec.lightsOn !== undefined) setLightsOn(spec.lightsOn);
    if (spec.alarmActive) triggerAlarm();
    if (spec.meltdownTriggered) triggerMeltdown();
    if (spec.wreckage) setWreckage(true);
    if (spec.fenceHealth !== undefined && gate) {
      gate.userData.health = spec.fenceHealth;
      if (spec.fenceHealth <= 0) breakGate(0, 15, true);
    }
  }

  hooks.checkNuclearGateCollision = checkGateCollision;
  hooks.damageNuclearGate = damageGate;
  hooks.nuclearButtonPress = tryPressButton;
  hooks.nuclearSwitchFlip = tryFlipSwitch;
  hooks.nuclearDoorInteract = tryInteractDoor;

  console.log('[nuclear] System installed (press F to toggle facility blast doors)');
}

function update(dt, elapsed) {
  if (!facility) {
    const data = resolveFacility();
    if (!data) return;
    bindFacility(data);
  }

  facility._lastSystemTickMs = performance.now();

  // 1. Continuous vehicle ramming detection for the main chain-link gate
  monitorGateVehicleImpact(dt);

  // 2. Update F-key controlled sliding blast doors
  updateSlidingDoors(dt, elapsed);

  // 3. Update knocked-down chain-link fence gate physics
  updateFallingFencePanels(dt);

  // 4. Steam vent animation
  for (const vent of steamVents) {
    vent.rotation.y += dt * 0.3;
    vent.scale.y = 1 + Math.sin(elapsed * 4) * 0.15;
  }

  // 5. Cherenkov research core pulse
  const coreChamber = facility.researchLab?.coreChamber;
  if (coreChamber && !wreckage) {
    coreChamber.rotation.y += dt * (alarmActive ? 1.8 : 0.35);
    const rods = facility.researchLab?.coreRods || [];
    for (let i = 0; i < rods.length; i++) {
      const rod = rods[i];
      if (rod.material) {
        if (alarmActive || meltdownTriggered) {
          rod.material.emissive.setHex(0xff2244);
          rod.material.emissiveIntensity = 3.5 + Math.sin(elapsed * 18 + i) * 1.5;
        } else {
          rod.material.emissiveIntensity = 2.4 + Math.sin(elapsed * 5 + i) * 0.5;
        }
      }
    }
  }

  // 6. Beacon strobe
  if (!wreckage) {
    for (const beacon of beacons) {
      if (beacon.userData.initialOn) {
        const light = beacon.children[0];
        if (light && light.material) {
          const speed = alarmActive ? 24 : 12;
          light.material.emissiveIntensity = 2.2 + Math.sin(elapsed * speed) * 1.6;
        }
      }
    }
  }

  // 7. Emergency strobe lights inside Research & Control building
  if (alarmActive && !wreckage) {
    const pulse = 1.2 + Math.sin(elapsed * 16) * 0.8;
    for (const light of emergencyLights) {
      if (light.material) light.material.emissiveIntensity = pulse;
    }
  }

  // 8. Big Red Button glow pulse
  if (bigRedButton && buttonGlow && bigRedButton.userData.armed) {
    buttonGlow.material.emissiveIntensity = 4.0 + Math.sin(elapsed * 20) * 2.0;
    buttonGlow.scale.setScalar(1 + Math.sin(elapsed * 15) * 0.1);
  }

  // 9. Countdown sequence
  if (alarmActive && !meltdownTriggered && countdown > 0) {
    countdown -= dt;
    if (countdown <= 0) {
      triggerMeltdown();
    } else {
      updateConsoleCountdown(Math.ceil(countdown));
      if (Math.floor(countdown) !== Math.floor(countdown + dt)) {
        sfx.playAt('click', bigRedButton.getWorldPosition(new THREE.Vector3()), 0.4, 1.28);
      }
    }
  }

  // 10. Meltdown & explosion sequence
  if (meltdownTriggered && !wreckage) {
    explosionTime += dt;
    updateMeltdownSequence(explosionTime);
  }

  // 11. Shockwave expansion
  if (shockwaveActive) {
    shockwaveRadius += dt * 80;
    if (shockwaveRadius > EXPLOSION_RADIUS) {
      shockwaveActive = false;
      applyShockwaveDamage();
    } else {
      updateShockwaveVisual(shockwaveRadius);
    }
  }

  // 12. Active explosion debris physics
  updateDebrisPhysics(dt);

  // 13. Screen shake near meltdown
  if (meltdownTriggered && !wreckage) {
    const [px, , pz] = getPlayerWorldCoords();
    if (typeof px === 'number' && typeof pz === 'number') {
      const d2 = dist2(px, pz, facility.anchors.reactorDome[0], facility.anchors.reactorDome[2]);
      if (d2 < EXPLOSION_RADIUS * EXPLOSION_RADIUS) {
        const intensity = Math.max(0, 1 - Math.sqrt(d2) / EXPLOSION_RADIUS);
        hooks.triggerScreenShake?.(intensity * 2.0, 0.1);
      }
    }
  }
}

function reset() {
  detachKeyListener();
  facility = null;
  gate = null;
  fencePanels = [];
  fallingPanels = [];
  slidingDoors = [];
  beacons = [];
  floodlights = [];
  bigRedButton = null;
  buttonGlow = null;
  emergencyLights = [];
  steamVents = [];
  consoleScreens = [];
  lightPanel = null;
  floodSwitch = null;
  beaconSwitch = null;
  activeDebris = [];
  prevPositions.clear();
  alarmActive = false;
  meltdownTriggered = false;
  wreckage = false;
  countdown = 0;
  explosionTime = 0;
  shockwaveActive = false;
  shockwaveRadius = 0;

  hooks.checkNuclearGateCollision = null;
  hooks.damageNuclearGate = null;
  hooks.nuclearButtonPress = null;
  hooks.nuclearSwitchFlip = null;
  hooks.nuclearDoorInteract = null;
}

// =========================================================================
// 1. GATE COLLISION — Vehicle smashes through chain-link fence gate
// =========================================================================
function getGateWorldPos() {
  if (gate) {
    gate.getWorldPosition(_gateWorldPos);
    return [_gateWorldPos.x, _gateWorldPos.z];
  }
  return [facility.anchors.gate[0], facility.anchors.gate[2]];
}

function collectCandidateEntities() {
  const candidates = [];
  const seen = new Set();

  const add = (key, obj, forceVehicle = false) => {
    if (!obj || typeof obj !== 'object' || seen.has(obj)) return;
    const x = obj.x ?? obj.pos?.x ?? obj.position?.x;
    const z = obj.z ?? obj.pos?.z ?? obj.position?.z;
    if (typeof x !== 'number' || typeof z !== 'number') return;
    seen.add(obj);
    candidates.push({ key, obj, x, z, forceVehicle });
  };

  add('player', player, false);
  add('player.veh', player.veh, true);
  add('player.vehicle', player.vehicle, true);
  add('player.car', player.car, true);
  add('aura.veh', aura.veh, true);
  add('aura.vehicle', aura.vehicle, true);
  add('aura.car', aura.car, true);
  add('aura.playerVeh', aura.playerVeh, true);

  for (const list of [aura.vehicles, aura.cars, aura.vehs]) {
    if (Array.isArray(list)) {
      list.forEach((v, idx) => add(`list_${idx}`, v, true));
    }
  }

  return candidates;
}

function monitorGateVehicleImpact(dt) {
  if (!gate || gate.userData.broken || wreckage) return;

  const [gateX, gateZ] = getGateWorldPos();
  // Only worth scanning every vehicle when the player is anywhere near the gate.
  if (Math.hypot(player.x - gateX, player.z - gateZ) > 260) return;
  const candidates = collectCandidateEntities();

  for (const c of candidates) {
    const prev = prevPositions.get(c.key);
    let instSpeed = 0;
    let moveYaw = c.obj.yaw ?? c.obj.rotY ?? c.obj.rotation?.y ?? Math.PI;

    if (prev && dt > 0) {
      const dx = c.x - prev.x;
      const dz = c.z - prev.z;
      const dist = Math.hypot(dx, dz);
      instSpeed = dist / dt;
      if (dist > 0.01) {
        moveYaw = Math.atan2(dx, dz);
      }
    }
    prevPositions.set(c.key, { x: c.x, z: c.z });

    const inVehicle = c.forceVehicle || Boolean(
      c.obj.veh || c.obj.vehicle || c.obj.car || c.obj.inVehicle ||
      c.obj.inVeh || c.obj.driving || c.obj.isDriving ||
      aura.inVehicle || aura.driving
    );

    const reportedSpeed = Math.abs(
      c.obj.speed ?? c.obj.v ?? c.obj.vel ?? c.obj.veh?.speed ?? c.obj.vehicle?.speed ?? instSpeed
    );

    if (
      Math.abs(c.x - gateX) <= 7.0 &&
      Math.abs(c.z - gateZ) <= 6.5 &&
      (inVehicle || reportedSpeed >= GATE_BREAK_SPEED)
    ) {
      breakGate(moveYaw, Math.max(reportedSpeed, 14));
      return;
    }
  }
}

function checkGateCollision(vehicle, speed) {
  if (!gate || gate.userData.broken || wreckage) return false;

  const [gateX, gateZ] = getGateWorldPos();
  const vx = vehicle.x ?? vehicle.position?.x ?? gateX;
  const vz = vehicle.z ?? vehicle.position?.z ?? gateZ;

  if (Math.abs(vx - gateX) > 7.5 || Math.abs(vz - gateZ) > 6.8) {
    return false;
  }

  const impactSpeed = Math.abs(speed ?? vehicle.speed ?? 14);
  breakGate(vehicle.yaw ?? Math.PI, Math.max(impactSpeed, 14));

  if (typeof vehicle.speed === 'number' && vehicle.speed < 8) {
    vehicle.speed = 12;
  }
  return true;
}

function damageGate(amount, impactYaw = Math.PI, impactSpeed = 12) {
  if (!gate || gate.userData.broken) return false;
  gate.userData.health = Math.max(0, (gate.userData.health ?? GATE_HEALTH_MAX) - amount);

  if (gate.userData.health <= 0) {
    breakGate(impactYaw, impactSpeed);
    return true;
  }

  const dentRatio = 1 - gate.userData.health / GATE_HEALTH_MAX;
  for (const panel of fencePanels) {
    const side = panel.userData.side || 1;
    panel.rotation.y = side * dentRatio * 0.25;
  }
  sfx.metalClang(gate.getWorldPosition(_gateWorldPos));
  return true;
}

function purgeSolidBox(sb) {
  if (!sb) return;
  sb.x0 = 0; sb.x1 = 0;
  sb.y0 = -9999; sb.y1 = -9998;
  sb.z0 = 0; sb.z1 = 0;
  if ('minX' in sb) { sb.minX = 0; sb.maxX = 0; sb.minY = -9999; sb.maxY = -9998; sb.minZ = 0; sb.maxZ = 0; }
  sb.disabled = true;
  sb.active = false;
  sb.broken = true;

  const lists = [facility?.boxes, aura.boxes, aura.solids, aura.solidBoxes, aura.colliders];
  for (const list of lists) {
    if (Array.isArray(list)) {
      const idx = list.indexOf(sb);
      if (idx >= 0) list.splice(idx, 1);
    }
  }
}

function breakGate(vehicleYaw = Math.PI, impactSpeed = 15, instant = false) {
  if (!gate || gate.userData.broken) return;
  gate.userData.broken = true;
  gate.userData.health = 0;

  purgeSolidBox(gate.userData.solidBox);
  reindexAll?.();

  const dirX = Math.sin(vehicleYaw) || 0;
  const dirZ = Math.cos(vehicleYaw) || -1;
  const force = Math.min(24, Math.max(12, impactSpeed * 0.9));

  for (const panel of fencePanels) {
    const side = panel.userData.side || 1;
    if (instant) {
      panel.rotation.x = dirZ <= 0 ? -Math.PI / 2 : Math.PI / 2;
      panel.position.y = 0.25;
      panel.position.z += dirZ * 3.5;
      panel.userData.fencePanel = false;
    } else {
      fallingPanels.push({
        mesh: panel,
        vx: dirX * force + side * 3.8,
        vy: 4.0 + Math.random() * 2.5,
        vz: dirZ * force,
        rx: (dirZ <= 0 ? -1 : 1) * (3.5 + Math.random() * 1.2),
        ry: side * (2.0 + Math.random() * 1.2),
        rz: -side * 1.5,
        elapsed: 0,
        settled: false
      });
    }
  }

  if (!instant && facility?.interior) {
    createGateSparks(0, 2.5, 49.5);
  }

  if (!instant) sfx.crash(gate.getWorldPosition(_gateWorldPos), Math.min(1, impactSpeed / 23));
  pushFeed('PERIMETER BREACH — CHAIN-LINK SECURITY GATE DESTROYED', 'border-l-red-500');

  if (!alarmActive) triggerAlarm();
}

function updateFallingFencePanels(dt) {
  for (let i = fallingPanels.length - 1; i >= 0; i--) {
    const item = fallingPanels[i];
    if (item.settled) continue;

    item.elapsed += dt;
    item.vy -= 18.0 * dt;

    item.mesh.position.x += item.vx * dt;
    item.mesh.position.y += item.vy * dt;
    item.mesh.position.z += item.vz * dt;

    item.mesh.rotation.x += item.rx * dt;
    item.mesh.rotation.y += item.ry * dt;
    item.mesh.rotation.z += item.rz * dt;

    if (item.mesh.position.y <= 0.15 && item.vy < 0) {
      item.mesh.position.y = 0.15;
      item.vy = -item.vy * 0.25;
      item.vx *= 0.45;
      item.vz *= 0.45;
      item.rx *= 0.35;
      item.ry *= 0.35;
      item.rz *= 0.35;

      if (Math.abs(item.vy) < 0.8 || item.elapsed > 2.2) {
        item.mesh.rotation.x = Math.sign(item.mesh.rotation.x || -1) * (Math.PI / 2);
        item.mesh.rotation.z = 0;
        item.mesh.userData.fencePanel = false;
        item.settled = true;
      }
    }
  }
}

function createGateSparks(lx, ly, lz) {
  for (let i = 0; i < 16; i++) {
    const spark = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.18, 0.18),
      new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0xfbbf24 : 0x94a3b8 })
    );
    spark.position.set(lx + (Math.random() - 0.5) * 8, ly + Math.random() * 3, lz);
    facility.interior.add(spark);
    activeDebris.push({
      mesh: spark,
      vx: (Math.random() - 0.5) * 14,
      vy: 4 + Math.random() * 8,
      vz: -4 - Math.random() * 12,
      life: 1.2 + Math.random() * 0.8
    });
  }
}

// =========================================================================
// 2. MANUAL F-KEY SLIDING BLAST DOORS
// =========================================================================
function restoreDoorBox(sb, b) {
  if (!sb || !b) return;
  Object.assign(sb, b, {
    minX: b.minX ?? b.x0,
    maxX: b.maxX ?? b.x1,
    minY: b.minY ?? b.y0,
    maxY: b.maxY ?? b.y1,
    minZ: b.minZ ?? b.z0,
    maxZ: b.maxZ ?? b.z1,
    disabled: false,
    active: true,
    broken: false
  });
  if (Array.isArray(worldBoxes) && !worldBoxes.includes(sb)) worldBoxes.push(sb);
  if (Array.isArray(facility?.boxes) && !facility.boxes.includes(sb)) facility.boxes.push(sb);
}

function setDoorCollidersOpen(door, open) {
  if (open) {
    if (door.collidersRemoved) return;
    door.collidersRemoved = true;
    purgeSolidBox(door.leftSolid);
    purgeSolidBox(door.rightSolid);
    reindexAll?.();
  } else {
    if (!door.collidersRemoved) return;
    door.collidersRemoved = false;
    restoreDoorBox(door.leftSolid, door.closedBounds?.left);
    restoreDoorBox(door.rightSolid, door.closedBounds?.right);
    reindexAll?.();
  }
}

function updateSlidingDoors(dt, elapsed) {
  for (const door of slidingDoors) {
    const lockdown = meltdownTriggered && !wreckage && door.id !== 'main_entrance';
    door.locked = lockdown;

    const desiredOpen = wreckage
      ? 1
      : (!door.locked && door.isOpen) ? 1 : 0;

    if (door.openProgress < desiredOpen) {
      door.openProgress = Math.min(desiredOpen, door.openProgress + dt * DOOR_SLIDE_SPEED);
    } else if (door.openProgress > desiredOpen) {
      door.openProgress = Math.max(desiredOpen, door.openProgress - dt * DOOR_SLIDE_SPEED);
    }

    const t = door.openProgress;
    const eased = t * t * (3 - 2 * t);
    const leafCenterOffset = door.closedOffset + eased * door.slideDistance;

    door.leftLeaf.position.z = -leafCenterOffset;
    door.rightLeaf.position.z = leafCenterOffset;

    setDoorCollidersOpen(door, door.openProgress > 0.35);

    const isMoving = Math.abs(door.openProgress - desiredOpen) > 0.01;
    for (const led of door.statusMeshes || []) {
      if (!led.material) continue;
      if (door.locked) {
        led.material.emissive.setHex(0xdc2626);
        led.material.emissiveIntensity = 1.8 + Math.sin(elapsed * 14) * 0.8;
      } else if (isMoving) {
        led.material.emissive.setHex(0xfbbf24);
        led.material.emissiveIntensity = 2.0;
      } else {
        led.material.emissive.setHex(0x10b981);
        led.material.emissiveIntensity = door.openProgress > 0.5 ? 2.4 : 1.4;
      }
    }
  }
}

function tryInteractDoor() {
  if (!facility) {
    const data = resolveFacility();
    if (!data) return false;
    bindFacility(data);
  }
  if (wreckage) return false;

  const now = performance.now();
  if (now - lastDoorToggleMs < 180) return true;

  const [px, py, pz] = getPlayerWorldCoords();
  if (typeof px !== 'number' || typeof pz !== 'number' || Number.isNaN(px) || Number.isNaN(pz)) {
    return false;
  }

  let closest = null;
  let bestD2 = DOOR_INTERACT_RADIUS * DOOR_INTERACT_RADIUS;

  for (const door of slidingDoors) {
    door.group.getWorldPosition(_doorWorldPos);
    const dx = px - _doorWorldPos.x;
    const dz = pz - _doorWorldPos.z;
    const dyOk = typeof py === 'number' && !Number.isNaN(py) ? Math.abs(py - _doorWorldPos.y) < 5.5 : true;
    if (!dyOk) continue;

    const d2 = dx * dx + dz * dz;
    if (d2 <= bestD2) {
      bestD2 = d2;
      closest = door;
    }
  }

  if (!closest) return false;

  lastDoorToggleMs = now;

  if (closest.locked) {
    pushFeed(`${closest.name.toUpperCase()} — LOCKED BY CONTAINMENT PROTOCOL`, 'border-l-red-500');
    sfx.playAt('click', closest.group.getWorldPosition(_doorWorldPos), 0.33, 0.8);
    return true;
  }

  closest.isOpen = !closest.isOpen;
  pushFeed(
    `${closest.name.toUpperCase()} — ${closest.isOpen ? 'OPENING' : 'CLOSING'}`,
    'border-l-emerald-400'
  );
  sfx.playAt('gear', closest.group.getWorldPosition(_doorWorldPos), 0.56, closest.isOpen ? 0.72 : 0.65);
  return true;
}

// =========================================================================
// 3. LIGHT CONTROLS — Floodlights and Warning Beacons
// =========================================================================
function tryFlipSwitch(switchType) {
  if (!facility || wreckage) return false;

  if (switchType === 'floodlights' && floodSwitch) {
    const newState = !floodSwitch.userData.state;
    floodSwitch.userData.state = newState;
    setFloodlights(newState);
    updateSwitchVisual(floodSwitch, newState);
    updateIndicator('floodlights', newState);
    pushFeed(newState ? 'FACILITY FLOODLIGHTS ACTIVATED' : 'FACILITY FLOODLIGHTS DEACTIVATED', 'border-l-amber-400');
    sfx.playAt('click', floodSwitch.getWorldPosition(new THREE.Vector3()), 0.3, newState ? 1.12 : 0.9);
    return true;
  }

  if (switchType === 'beacons' && beaconSwitch) {
    const newState = !beaconSwitch.userData.state;
    beaconSwitch.userData.state = newState;
    setBeacons(newState);
    updateSwitchVisual(beaconSwitch, newState);
    updateIndicator('beacons', newState);
    pushFeed(newState ? 'WARNING BEACONS ACTIVATED' : 'WARNING BEACONS DEACTIVATED', 'border-l-amber-400');
    sfx.playAt('click', beaconSwitch.getWorldPosition(new THREE.Vector3()), 0.3, newState ? 1.12 : 0.9);
    return true;
  }

  return false;
}

function setLightsOn(on) {
  setFloodlights(on);
  setBeacons(on);
  if (floodSwitch) { floodSwitch.userData.state = on; updateSwitchVisual(floodSwitch, on); }
  if (beaconSwitch) { beaconSwitch.userData.state = on; updateSwitchVisual(beaconSwitch, on); }
  updateIndicator('floodlights', on);
  updateIndicator('beacons', on);
}

function setFloodlights(on) {
  for (const fl of floodlights) {
    const head = fl.children.find(c => c.userData.floodHead);
    if (head && head.material) {
      if (on) {
        head.material.emissive.setHex(0xfff8e7);
        head.material.emissiveIntensity = 3.0;
        head.visible = true;
      } else {
        head.material.emissive.setHex(0x1a1810);
        head.material.emissiveIntensity = 0.05;
        head.visible = false;
      }
    }
  }
}

function setBeacons(on) {
  for (const beacon of beacons) {
    const light = beacon.children[0];
    if (light && light.material) {
      if (on) {
        light.material.emissive.setHex(0xdc2626);
        light.material.emissiveIntensity = 2.0;
        beacon.userData.initialOn = true;
      } else {
        light.material.emissive.setHex(0x3d0d0d);
        light.material.emissiveIntensity = 0.1;
        beacon.userData.initialOn = false;
      }
    }
  }
}

function updateSwitchVisual(switchGroup, on) {
  const toggle = switchGroup.userData.toggleMesh;
  if (toggle) {
    toggle.position.x = on ? 0.15 : -0.15;
    toggle.material.emissive.setHex(on ? 0x00ff44 : 0xdc2626);
    toggle.material.emissiveIntensity = on ? 1.2 : 0.5;
  }
}

function updateIndicator(type, on) {
  for (const child of lightPanel?.children || []) {
    if (child.userData.indicator === type && child.material) {
      child.material.emissive.setHex(on ? 0x00ff44 : 0xdc2626);
      child.material.emissiveIntensity = on ? 2.0 : 0.5;
    }
  }
}

// =========================================================================
// 4. BIG RED SCRAM BUTTON — Countdown → Meltdown → Explosion → Wreckage
// =========================================================================
function tryPressButton() {
  if (!bigRedButton || bigRedButton.userData.armed || wreckage) return false;

  bigRedButton.userData.armed = true;
  bigRedButton.userData.countdown = COUNTDOWN_DURATION;
  countdown = COUNTDOWN_DURATION;
  if (buttonGlow) buttonGlow.visible = true;

  if (bigRedButton.userData.safetyCover) {
    bigRedButton.userData.safetyCover.rotation.x = -Math.PI * 0.65;
  }

  triggerAlarm();

  const cap = bigRedButton.children.find(c => c.userData.buttonCap);
  if (cap && cap.material) {
    cap.position.y = 0.14;
    cap.material.emissive.setHex(0xff3333);
    cap.material.emissiveIntensity = 4.0;
  }

  pushFeed('⚠ EMERGENCY SCRAM OVERRIDE — CORE MELTDOWN IN T-MINUS 10 SECONDS ⚠', 'border-l-red-500');
  sfx.playAt('alarm', bigRedButton.getWorldPosition(new THREE.Vector3()), 0.65);

  return true;
}

function triggerAlarm() {
  if (alarmActive) return;
  alarmActive = true;

  for (const light of emergencyLights) {
    light.visible = true;
  }

  for (const beacon of beacons) {
    beacon.userData.initialOn = true;
  }

  updateConsoleAlarm();
}

function updateConsoleCountdown() {
  for (const screen of consoleScreens) {
    if (screen.material && screen.material.emissive) {
      screen.material.emissive.setHex(0xff2222);
      screen.material.emissiveIntensity = 1.6 + Math.sin(Date.now() * 0.015) * 0.6;
    }
  }
}

function updateConsoleAlarm() {
  for (const screen of consoleScreens) {
    if (screen.material) {
      screen.material.emissive.setHex(0xff0000);
      screen.material.emissiveIntensity = 2.0;
    }
  }
}

function triggerMeltdown() {
  if (meltdownTriggered) return;
  meltdownTriggered = true;
  alarmActive = false;
  countdown = 0;
  explosionTime = 0;

  if (buttonGlow) buttonGlow.visible = false;
  const cap = bigRedButton?.children.find(c => c.userData.buttonCap);
  if (cap && cap.material) {
    cap.material.emissive.setHex(0x3d0d0d);
    cap.material.emissiveIntensity = 0.1;
  }

  pushFeed('☢ CORE MELTDOWN — CONTAINMENT FAILURE IMMINENT ☢', 'border-l-red-500');
}

function updateMeltdownSequence(t) {
  if (t < 1.0) {
    const domeMesh = facility.reactorMesh || facility.reactorDome;
    if (domeMesh && domeMesh.material) {
      domeMesh.material.emissive.setHex(0xff4400);
      domeMesh.material.emissiveIntensity = t * 5.0;
    }
    for (const vent of steamVents) {
      vent.scale.y = 1 + t * 3;
      vent.material.opacity = 0.18 + t * 0.5;
    }
  } else if (t < 2.0) {
    const phase = t - 1.0;
    for (const tower of facility.coolingTowers) {
      if (tower.material) {
        tower.material.emissive.setHex(0xffaa44);
        tower.material.emissiveIntensity = phase * 2.5;
      }
    }
  } else if (t >= 2.0 && !shockwaveActive) {
    triggerExplosion();
  }
}

function triggerExplosion() {
  shockwaveActive = true;
  shockwaveRadius = 0;

  createExplosionEffect(0, 22, -14);

  if (facility.reactorDome) {
    facility.reactorDome.visible = false;
    createDebris(0, 20, -14);
  }

  for (const tower of facility.coolingTowers) {
    tower.visible = false;
    createDebris(tower.position.x, 22, tower.position.z);
  }

  destroyControlRoom();
  setFloodlights(false);
  setBeacons(false);

  pushFeed('☢☢☢ NUCLEAR DETONATION — FACILITY DESTROYED ☢☢☢', 'border-l-red-500');
}

function createExplosionEffect(x, y, z) {
  const shockwaveGeo = new THREE.RingGeometry(1, 2, 64);
  const shockwaveMat = new THREE.MeshBasicMaterial({
    color: 0xffaa00,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const shockwave = new THREE.Mesh(shockwaveGeo, shockwaveMat);
  shockwave.position.set(x, 1.5, z);
  shockwave.rotation.x = -Math.PI / 2;
  shockwave.userData.shockwave = true;
  facility.interior.add(shockwave);

  const fireballGeo = new THREE.SphereGeometry(5, 16, 12);
  const fireballMat = new THREE.MeshBasicMaterial({
    color: 0xff6600,
    transparent: true,
    opacity: 0.92,
    depthWrite: false
  });
  const fireball = new THREE.Mesh(fireballGeo, fireballMat);
  fireball.position.set(x, y, z);
  fireball.userData.fireball = true;
  fireball.userData.startTime = performance.now();
  facility.interior.add(fireball);
  sfx.explosion(fireball.getWorldPosition(new THREE.Vector3()));

  for (let i = 0; i < 36; i++) {
    const chunk = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 1.4, 1.4),
      new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.9, metalness: 0.1 })
    );
    chunk.position.set(
      x + (Math.random() - 0.5) * 18,
      y + Math.random() * 10,
      z + (Math.random() - 0.5) * 18
    );
    facility.interior.add(chunk);
    activeDebris.push({
      mesh: chunk,
      vx: (Math.random() - 0.5) * 38,
      vy: Math.random() * 26 + 12,
      vz: (Math.random() - 0.5) * 38,
      life: 5 + Math.random() * 4
    });
  }
}

function createDebris(x, y, z) {
  for (let i = 0; i < 16; i++) {
    const chunk = new THREE.Mesh(
      new THREE.BoxGeometry(1.2 + Math.random() * 2, 1.2 + Math.random() * 2, 1.2 + Math.random() * 2),
      new THREE.MeshStandardMaterial({ color: 0x444444, roughness: 0.85, metalness: 0.2 })
    );
    chunk.position.set(
      x + (Math.random() - 0.5) * 24,
      y + (Math.random() - 0.5) * 10,
      z + (Math.random() - 0.5) * 24
    );
    chunk.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    facility.interior.add(chunk);
    activeDebris.push({
      mesh: chunk,
      vx: (Math.random() - 0.5) * 26,
      vy: Math.random() * 18 + 6,
      vz: (Math.random() - 0.5) * 26,
      life: 7 + Math.random() * 5
    });
  }
}

function updateDebrisPhysics(dt) {
  for (let i = activeDebris.length - 1; i >= 0; i--) {
    const d = activeDebris[i];
    d.life -= dt;
    if (d.life <= 0) {
      d.mesh.parent?.remove(d.mesh);
      activeDebris.splice(i, 1);
      continue;
    }
    d.vy -= 16 * dt;
    d.mesh.position.x += d.vx * dt;
    d.mesh.position.y += d.vy * dt;
    d.mesh.position.z += d.vz * dt;
    d.mesh.rotation.x += 2.5 * dt;
    d.mesh.rotation.z += 2.0 * dt;

    if (d.mesh.position.y < 0.5 && d.vy < 0) {
      d.mesh.position.y = 0.5;
      d.vy = -d.vy * 0.35;
      d.vx *= 0.6;
      d.vz *= 0.6;
    }
  }
}

function destroyControlRoom() {
  const cr = facility.controlRoom;
  if (cr) {
    for (const light of cr.emergencyLights) {
      if (light.material) light.material.emissiveIntensity = 0.6;
    }
  }
}

function updateShockwaveVisual(radius) {
  for (const child of facility.interior.children) {
    if (child.userData.shockwave) {
      child.scale.setScalar(radius);
      child.material.opacity = Math.max(0, 0.85 * (1 - radius / EXPLOSION_RADIUS));
    }
    if (child.userData.fireball) {
      const t = (performance.now() - child.userData.startTime) / 1000;
      child.scale.setScalar(1 + t * 15);
      child.material.opacity = Math.max(0, 0.92 * (1 - t / 2.2));
    }
  }
}

function applyShockwaveDamage() {
  const [px, , pz] = getPlayerWorldCoords();
  if (typeof px === 'number' && typeof pz === 'number') {
    const d2 = dist2(px, pz, facility.anchors.reactorDome[0], facility.anchors.reactorDome[2]);
    if (d2 < EXPLOSION_RADIUS * EXPLOSION_RADIUS) {
      const damage = Math.floor(100 * (1 - Math.sqrt(d2) / EXPLOSION_RADIUS));
      hooks.applyPlayerDamage?.(damage, 'nuclear');
      pushFeed(`SHOCKWAVE IMPACT — ${damage} RADIATION DAMAGE`, 'border-l-red-500');
    }
  }

  hooks.destroyNearbyEntities?.(facility.anchors.reactorDome[0], facility.anchors.reactorDome[2], EXPLOSION_RADIUS);
  setWreckage(true);
}

function setWreckage(on) {
  wreckage = on;
  if (on) {
    meltdownTriggered = false;
    alarmActive = false;
    createCrater(facility.anchors.reactorDome[0], facility.anchors.reactorDome[2]);
    hooks.createRadiationZone?.(facility.anchors.reactorDome[0], facility.anchors.reactorDome[2], EXPLOSION_RADIUS);
    pushFeed('RADIATION ZONE ESTABLISHED — AREA CONDEMNED', 'border-l-red-500');
  }
}

function createCrater(x, z) {
  console.log('[nuclear] Crater created at', x, z);
}

// =========================================================================
// STATE SERIALIZATION
// =========================================================================
export function getState() {
  return {
    fenceHealth: gate?.userData.health ?? GATE_HEALTH_MAX,
    lightsOn: floodSwitch?.userData.state ?? true,
    alarmActive,
    meltdownTriggered,
    wreckage
  };
}

export default { install, update, reset, getState };
