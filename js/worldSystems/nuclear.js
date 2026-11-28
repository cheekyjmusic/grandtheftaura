// =============================================================================
// worldSystems/nuclear.js — NUCLEAR FACILITY INTERACTIVE SYSTEMS
//
// Handles:
//   1. Vehicle collision breaking/knocking down the chainlink entrance fence
//   2. Interactive light controls inside the control room (floodlights + beacons)
//   3. Big Red Button → countdown/alarm → massive explosion → shockwave → wreckage
// =============================================================================
import { aura, player, pushFeed, hooks } from '../state.js';
import { sfx } from '../audio.js';
import { dist2, getPlacement } from '../worldkit.js';
import * as THREE from 'three';

let facility = null;
let gate = null;
let fencePanels = [];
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

let alarmActive = false;
let meltdownTriggered = false;
let wreckage = false;
let countdown = 0;
let countdownInterval = null;
let explosionTime = 0;
let shockwaveActive = false;
let shockwaveRadius = 0;

const GATE_BREAK_SPEED = 12; // m/s minimum to break gate
const GATE_HEALTH_MAX = 100;
const EXPLOSION_RADIUS = 120; // meters
const SHOCKWAVE_DURATION = 3.0; // seconds
const COUNTDOWN_DURATION = 10; // seconds

function install(spec) {
  const placement = getPlacement('nf/reactor');
  if (!placement || !placement.data) {
    console.warn('[nuclear] Facility not found');
    return;
  }
  facility = placement.data;
  gate = facility.gate;
  fencePanels = facility.fencePanels || [];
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

  // Restore system state from spec
  if (spec) {
    if (spec.lightsOn !== undefined) setLightsOn(spec.lightsOn);
    if (spec.alarmActive) triggerAlarm();
    if (spec.meltdownTriggered) triggerMeltdown();
    if (spec.wreckage) setWreckage(true);
    if (spec.fenceHealth !== undefined && gate) gate.userData.health = spec.fenceHealth;
  }

  // Hook into vehicle collision system
  hooks.checkNuclearGateCollision = checkGateCollision;
  hooks.nuclearButtonPress = tryPressButton;
  hooks.nuclearSwitchFlip = tryFlipSwitch;

  console.log('[nuclear] System installed');
}

function update(dt, elapsed) {
  // Update steam vent animation
  for (const vent of steamVents) {
    vent.rotation.y += dt * 0.3;
    vent.scale.y = 1 + Math.sin(elapsed * 4) * 0.15;
  }

  // Update beacon strobe
  if (!wreckage) {
    for (const beacon of beacons) {
      if (beacon.userData.initialOn && !alarmActive) {
        const light = beacon.children[0];
        if (light && light.material) {
          light.material.emissiveIntensity = 2.0 + Math.sin(elapsed * 15) * 1.5;
        }
      }
    }
  }

  // Update button glow pulse
  if (bigRedButton && buttonGlow && bigRedButton.userData.armed) {
    buttonGlow.material.emissiveIntensity = 4.0 + Math.sin(elapsed * 20) * 2.0;
    buttonGlow.scale.setScalar(1 + Math.sin(elapsed * 15) * 0.1);
  }

  // Update countdown
  if (alarmActive && !meltdownTriggered && countdown > 0) {
    countdown -= dt;
    if (countdown <= 0) {
      triggerMeltdown();
    } else {
      // Update console screens with countdown
      updateConsoleCountdown(Math.ceil(countdown));
      // Play countdown beep
      if (Math.floor(countdown) !== Math.floor(countdown + dt)) {
        sfx.uiClick(); // Reuse click sound as beep
      }
    }
  }

  // Update meltdown/explosion sequence
  if (meltdownTriggered && !wreckage) {
    explosionTime += dt;
    updateMeltdownSequence(explosionTime);
  }

  // Update shockwave
  if (shockwaveActive) {
    shockwaveRadius += dt * 80; // 80 m/s expansion
    if (shockwaveRadius > EXPLOSION_RADIUS) {
      shockwaveActive = false;
      applyShockwaveDamage();
    } else {
      updateShockwaveVisual(shockwaveRadius);
    }
  }

  // Screen shake for player near explosion
  if (meltdownTriggered && !wreckage) {
    const d2 = dist2(player.x, player.z, facility.anchors.reactorDome[0], facility.anchors.reactorDome[2]);
    if (d2 < EXPLOSION_RADIUS * EXPLOSION_RADIUS) {
      const intensity = Math.max(0, 1 - Math.sqrt(d2) / EXPLOSION_RADIUS);
      hooks.triggerScreenShake?.(intensity * 2.0, 0.1);
    }
  }
}

function reset() {
  facility = null;
  gate = null;
  fencePanels = [];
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
  alarmActive = false;
  meltdownTriggered = false;
  wreckage = false;
  countdown = 0;
  explosionTime = 0;
  shockwaveActive = false;
  shockwaveRadius = 0;
  if (countdownInterval) clearInterval(countdownInterval);
  hooks.checkNuclearGateCollision = null;
  hooks.nuclearButtonPress = null;
  hooks.nuclearSwitchFlip = null;
}

// =========================================================================
// 1. GATE COLLISION — Vehicle smashes through chainlink fence
// =========================================================================
function checkGateCollision(vehicle, speed) {
  if (!gate || gate.userData.broken || wreckage) return false;
  if (speed < GATE_BREAK_SPEED) return false;

  // Check if vehicle is at gate position
  const gateX = facility.anchors.gate[0];
  const gateZ = facility.anchors.gate[2];
  const d2 = dist2(vehicle.x, vehicle.z, gateX, gateZ);
  if (d2 > 100) return false; // 10m radius

  // Break the gate
  breakGate(vehicle.yaw);
  return true;
}

function breakGate(vehicleYaw) {
  if (gate.userData.broken) return;
  gate.userData.broken = true;
  gate.userData.health = 0;

  // Animate fence panels falling
  for (let i = 0; i < fencePanels.length; i++) {
    const panel = fencePanels[i];
    const delay = i * 0.15;
    setTimeout(() => {
      // Fall outward in direction of vehicle
      const fallDir = new THREE.Vector3(Math.sin(vehicleYaw), 0, Math.cos(vehicleYaw));
      animatePanelFall(panel, fallDir);
    }, delay * 1000);
  }

  // Play gate destruction sound
  sfx.crateBreak?.();
  pushFeed('PERIMETER BREACH — MAIN GATE DESTROYED', 'border-l-red-500');

  // Trigger alarm on perimeter breach
  if (!alarmActive) triggerAlarm();
}

function animatePanelFall(panel, fallDir) {
  const startRot = panel.rotation.clone();
  const startPos = panel.position.clone();
  const duration = 1.5;
  let elapsed = 0;

  function animate() {
    elapsed += 1/60; // approximate frame time
    const t = Math.min(1, elapsed / duration);
    const eased = t * t * t; // cubic ease

    // Rotate and translate
    panel.rotation.x = -Math.PI / 2 * eased;
    panel.position.x += fallDir.x * 3 * eased;
    panel.position.z += fallDir.z * 3 * eased;
    panel.position.y -= 2 * eased;

    if (t < 1) {
      requestAnimationFrame(animate);
    } else {
      // Remove collision after falling
      panel.userData.fencePanel = false;
    }
  }
  animate();
}

// =========================================================================
// 2. LIGHT CONTROLS — Floodlights and Warning Beacons
// =========================================================================
function tryFlipSwitch(switchType) {
  if (!facility || wreckage) return false;

  if (switchType === 'floodlights' && floodSwitch) {
    const newState = !floodSwitch.userData.state;
    floodSwitch.userData.state = newState;
    setFloodlights(newState);
    updateSwitchVisual(floodSwitch, newState);
    updateIndicator('floodlights', newState);
    pushFeed(newState ? 'FLOODLIGHTS ACTIVATED' : 'FLOODLIGHTS DEACTIVATED', 'border-l-amber-400');
    sfx.uiClick?.();
    return true;
  }

  if (switchType === 'beacons' && beaconSwitch) {
    const newState = !beaconSwitch.userData.state;
    beaconSwitch.userData.state = newState;
    setBeacons(newState);
    updateSwitchVisual(beaconSwitch, newState);
    updateIndicator('beacons', newState);
    pushFeed(newState ? 'WARNING BEACONS ACTIVATED' : 'WARNING BEACONS DEACTIVATED', 'border-l-amber-400');
    sfx.uiClick?.();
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
    toggle.material.emissiveIntensity = on ? 1.0 : 0.5;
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
// 3. BIG RED BUTTON — Countdown → Meltdown → Explosion → Wreckage
// =========================================================================
function tryPressButton() {
  if (!bigRedButton || bigRedButton.userData.armed || wreckage) return false;

  // Arm the button
  bigRedButton.userData.armed = true;
  bigRedButton.userData.countdown = COUNTDOWN_DURATION;
  countdown = COUNTDOWN_DURATION;
  buttonGlow.visible = true;

  // Start alarm
  triggerAlarm();

  // Update button appearance
  const cap = bigRedButton.children.find(c => c.userData.buttonCap);
  if (cap && cap.material) {
    cap.material.emissive.setHex(0xff3333);
    cap.material.emissiveIntensity = 4.0;
  }

  pushFeed('⚠ EMERGENCY SCRAM INITIATED — CORE MELTDOWN IN T-MINUS 10 SECONDS ⚠', 'border-l-red-500');
  sfx.alarm?.(); // Play alarm sound if available

  return true;
}

function triggerAlarm() {
  if (alarmActive) return;
  alarmActive = true;

  // Activate emergency lights
  for (const light of emergencyLights) {
    light.visible = true;
  }

  // Make beacons strobe faster
  for (const beacon of beacons) {
    beacon.userData.initialOn = true;
  }

  // Console screens show alarm
  updateConsoleAlarm();
}

function updateConsoleCountdown(seconds) {
  for (const screen of consoleScreens) {
    if (screen.material && screen.material.emissive) {
      screen.material.emissive.setHex(0xff3333);
      screen.material.emissiveIntensity = 1.5 + Math.sin(Date.now() * 0.01) * 0.5;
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

  // Button final state
  if (buttonGlow) buttonGlow.visible = false;
  const cap = bigRedButton?.children.find(c => c.userData.buttonCap);
  if (cap && cap.material) {
    cap.material.emissive.setHex(0x3d0d0d);
    cap.material.emissiveIntensity = 0.1;
  }

  pushFeed('☢ CORE MELTDOWN — CONTAINMENT FAILURE IMMINENT ☢', 'border-l-red-500');
  sfx.explosion?.(); // Big explosion sound
}

function updateMeltdownSequence(t) {
  // Phase 1: 0-1s — Reactor dome glows intensely
  if (t < 1.0) {
    const intensity = t;
    const dome = facility.reactorDome;
    if (dome && dome.material) {
      dome.material.emissive.setHex(0xff3300);
      dome.material.emissiveIntensity = intensity * 5.0;
    }
    // Steam vents go wild
    for (const vent of steamVents) {
      vent.scale.y = 1 + t * 3;
      vent.material.opacity = 0.15 + t * 0.5;
    }
  }
  // Phase 2: 1-2s — Cooling towers vent violently
  else if (t < 2.0) {
    const phase = (t - 1.0);
    for (const tower of facility.coolingTowers) {
      if (tower.material) {
        tower.material.emissive.setHex(0xffffff);
        tower.material.emissiveIntensity = phase * 2.0;
      }
    }
  }
  // Phase 3: 2s — EXPLOSION
  else if (t >= 2.0 && !shockwaveActive) {
    triggerExplosion();
  }
}

function triggerExplosion() {
  shockwaveActive = true;
  shockwaveRadius = 0;

  // Massive visual explosion at reactor dome
  createExplosionEffect(facility.anchors.reactorDome[0], facility.anchors.reactorDome[1] + 20, facility.anchors.reactorDome[2]);

  // Destroy reactor dome visually
  const dome = facility.reactorDome;
  if (dome) {
    dome.visible = false;
    // Create debris
    createDebris(facility.anchors.reactorDome[0], facility.anchors.reactorDome[1] + 20, facility.anchors.reactorDome[2]);
  }

  // Damage cooling towers
  for (const tower of facility.coolingTowers) {
    tower.visible = false;
    createDebris(tower.position.x, tower.position.y + 20, tower.position.z);
  }

  // Destroy control room
  destroyControlRoom();

  // Kill floodlights and beacons
  setFloodlights(false);
  setBeacons(false);

  pushFeed('☢☢☢ NUCLEAR DETONATION — FACILITY DESTROYED ☢☢☢', 'border-l-red-500');
}

function createExplosionEffect(x, y, z) {
  // Create expanding shockwave ring
  const shockwaveGeo = new THREE.RingGeometry(1, 2, 64);
  const shockwaveMat = new THREE.MeshBasicMaterial({
    color: 0xffaa00,
    transparent: true,
    opacity: 0.8,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const shockwave = new THREE.Mesh(shockwaveGeo, shockwaveMat);
  shockwave.position.set(x, y, z);
  shockwave.rotation.x = -Math.PI / 2;
  shockwave.userData.shockwave = true;
  shockwave.userData.startTime = performance.now();
  facility.interior.add(shockwave);

  // Rising fireball
  const fireballGeo = new THREE.SphereGeometry(5, 16, 12);
  const fireballMat = new THREE.MeshBasicMaterial({
    color: 0xff6600,
    transparent: true,
    opacity: 0.9,
    depthWrite: false
  });
  const fireball = new THREE.Mesh(fireballGeo, fireballMat);
  fireball.position.set(x, y, z);
  fireball.userData.fireball = true;
  fireball.userData.startTime = performance.now();
  facility.interior.add(fireball);

  // Mushroom cloud particle system (simplified)
  for (let i = 0; i < 30; i++) {
    const debris = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.9, metalness: 0.1 })
    );
    debris.position.set(
      x + (Math.random() - 0.5) * 20,
      y + Math.random() * 10,
      z + (Math.random() - 0.5) * 20
    );
    debris.userData.debris = true;
    debris.userData.velocity = new THREE.Vector3(
      (Math.random() - 0.5) * 30,
      Math.random() * 20 + 10,
      (Math.random() - 0.5) * 30
    );
    debris.userData.life = 5 + Math.random() * 5;
    facility.interior.add(debris);
  }
}

function createDebris(x, y, z) {
  for (let i = 0; i < 15; i++) {
    const debris = new THREE.Mesh(
      new THREE.BoxGeometry(
        1 + Math.random() * 2,
        1 + Math.random() * 2,
        1 + Math.random() * 2
      ),
      new THREE.MeshStandardMaterial({ 
        color: 0x444444, 
        roughness: 0.8, 
        metalness: 0.2 
      })
    );
    debris.position.set(
      x + (Math.random() - 0.5) * 30,
      y + (Math.random() - 0.5) * 10,
      z + (Math.random() - 0.5) * 30
    );
    debris.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    debris.userData.debris = true;
    debris.userData.velocity = new THREE.Vector3(
      (Math.random() - 0.5) * 20,
      Math.random() * 15 + 5,
      (Math.random() - 0.5) * 20
    );
    debris.userData.life = 10 + Math.random() * 10;
    facility.interior.add(debris);
  }
}

function destroyControlRoom() {
  // Make control room collapse
  const cr = facility.controlRoom;
  if (cr) {
    // Emergency lights stay on but flicker
    for (const light of cr.emergencyLights) {
      light.material.emissiveIntensity = 0.5;
    }
  }
}

function updateShockwaveVisual(radius) {
  // Update shockwave ring
  for (const child of facility.interior.children) {
    if (child.userData.shockwave) {
      child.scale.setScalar(radius);
      child.material.opacity = Math.max(0, 0.8 * (1 - radius / EXPLOSION_RADIUS));
    }
    if (child.userData.fireball) {
      const t = (performance.now() - child.userData.startTime) / 1000;
      child.scale.setScalar(1 + t * 15);
      child.material.opacity = Math.max(0, 0.9 * (1 - t / 2));
    }
  }
}

function applyShockwaveDamage() {
  // Damage player if in range
  const d2 = dist2(player.x, player.z, facility.anchors.reactorDome[0], facility.anchors.reactorDome[2]);
  if (d2 < EXPLOSION_RADIUS * EXPLOSION_RADIUS) {
    const damage = Math.floor(100 * (1 - Math.sqrt(d2) / EXPLOSION_RADIUS));
    hooks.applyPlayerDamage?.(damage, 'nuclear');
    pushFeed(`SHOCKWAVE IMPACT — ${damage} RADIATION DAMAGE`, 'border-l-red-500');
  }

  // Destroy nearby vehicles/props
  hooks.destroyNearbyEntities?.(facility.anchors.reactorDome[0], facility.anchors.reactorDome[2], EXPLOSION_RADIUS);

  // Transition to wreckage state
  setWreckage(true);
}

function setWreckage(on) {
  wreckage = on;
  if (on) {
    // Permanent wreckage state
    meltdownTriggered = false;
    alarmActive = false;
    
    // Create permanent crater
    createCrater(facility.anchors.reactorDome[0], facility.anchors.reactorDome[2]);
    
    // Radiation zone
    hooks.createRadiationZone?.(facility.anchors.reactorDome[0], facility.anchors.reactorDome[2], EXPLOSION_RADIUS);
    
    pushFeed('RADIATION ZONE ESTABLISHED — AREA CONDEMNED', 'border-l-red-500');
  }
}

function createCrater(x, z) {
  // This would integrate with terrain system
  // For now, mark the area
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
