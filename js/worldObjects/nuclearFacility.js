// =============================================================================
// worldObjects/nuclearFacility.js — AURA COUNTY NUCLEAR GENERATING STATION
//
// Occupies a 120×100 m site at (50, 780) — former speedway location.
// Perimeter: 4 m thick reinforced concrete wall, 10 m high, with a 12 m
// vehicle entrance gap guarded by a breakable chainlink fence gate.
//
// LAYOUT (local space, +Z = north):
//   Perimeter wall:  ±60 X, ±50 Z, 10 m high, 4 m thick
//   Entrance gap:   X ∈ [-6, +6] at Z = +50 (south face)
//   Cooling Tower 1:  Hyperboloid, base 28 m, top 14 m, height 55 m, at (-25, 0)
//   Cooling Tower 2:  Hyperboloid, base 28 m, top 14 m, height 55 m, at (+25, 0)
//   Reactor Dome:     Reinforced concrete dome, 32 m diameter, 40 m high, at (0, -15)
//   Control Room:     20×15×8 m building at (0, -35), with consoles, light switches, Big Red Button
//   Floodlights:      8× perimeter poles, 15 m high, toggleable
//   Warning Beacons:  4× red strobes on dome, toggleable
//
// PERF:
//   • Repetitive boxes (walls, fence posts, poles) batch through makeBoxBatcher()
//   • Cooling towers use InstancedMesh with parametric hyperboloid geometry
//   • Fence gate is a separate breakable object (vehicle collision)
//   • All lights are emissive materials (no dynamic PointLights)
// =============================================================================
import * as THREE from 'three';
import { aura } from '../state.js';
import { makeMat, worldRoot } from '../engine.js';
import { loadTexture } from '../assets.js';
import {
  UNIT_BOX, addSolidBox, flushInstances, geo, makeBox, reserveFootprint,
  resolveMat, rngFor, xform
} from '../worldkit.js';
import { mapRect, neon, zone } from './shell.js';

const M = (hex, opts) => makeMat(hex, opts);

/**
 * Static box batcher — identical contract to the concert hall one.
 */
function makeBoxBatcher() {
  const buckets = new Map();
  return {
    add(parent, w, h, d, x, y, z, mat, o = {}) {
      const cast = !!o.cast, recv = !!o.recv, order = o.order ?? 0;
      const key = parent.uuid + '|' + mat.uuid + '|' + (cast ? 1 : 0) + (recv ? 1 : 0) + '|' + order;
      let b = buckets.get(key);
      if (!b) {
        b = { parent, mat, cast, recv, order, name: o.name || null, t: [] };
        buckets.set(key, b);
      }
      if (!b.name && o.name) b.name = o.name;
      xform(b.t, x, y, z, w, h, d, o.rx || 0, o.ry || 0, o.rz || 0);
    },
    flush() {
      let meshes = 0, instances = 0;
      for (const b of buckets.values()) {
        const im = flushInstances(b.parent, UNIT_BOX, b.mat, b.t,
          { cast: b.cast, recv: b.recv, name: b.name });
        if (im) { im.renderOrder = b.order; meshes++; instances += b.t.length; }
      }
      buckets.clear();
      return { meshes, instances };
    }
  };
}

export function buildNuclearFacility(row) {
  const X = row.at[0], Z = row.at[1];
  const W = row.w ?? 120, D = row.d ?? 100;
  const HW = W / 2, HD = D / 2;
  const Y = row.baseY ?? 0.26;
  const WALL_H = 10;
  const WALL_T = 4;
  const IN_X = HW - WALL_T / 2; // 58
  const IN_Z = HD - WALL_T / 2; // 48
  const rng = rngFor(row.id || 'nf/reactor');

  const g = new THREE.Group();
  g.position.set(X, Y, Z);
  g.userData.studioName = row.name || 'AURA COUNTY NUCLEAR GENERATING STATION';
  worldRoot.add(g);
  const inn = new THREE.Group();
  inn.userData.studioName = 'Nuclear facility interior';
  g.add(inn);

  const boxes = [];
  const batcher = makeBoxBatcher();
  const B = (p, w, h, d, lx, ly, lz, m, o = {}) =>
    Array.isArray(m) ? makeBox(p, w, h, d, lx, ly, lz, m, o) : batcher.add(p, w, h, d, lx, ly, lz, m, o);
  const S = (x0, x1, y0, y1, z0, z1, tag, climb) => boxes.push(addSolidBox(
    X + x0, X + x1, Y + y0, Y + y1, Z + z0, Z + z1, tag, climb));

  // --- Materials -----------------------------------------------------------
  const concrete      = M(0x7d8280, { texType: 'concrete', repeatX: 12, repeatY: 8, roughness: 0.85 });
  const concreteDark  = M(0x3d4444, { texType: 'concrete', repeatX: 8, repeatY: 6, roughness: 0.75 });
  const rebar         = M(0x4a4a4a, { texType: 'brushedsteel', metalness: 0.85, roughness: 0.25 });
  const chainlink     = M(0x888888, { texType: 'chainlink', transparent: true, opacity: 0.4, metalness: 0.7, roughness: 0.3, side: THREE.DoubleSide });
  const steel         = resolveMat('steel');
  const steelDark     = M(0x2a2a2a, { texType: 'brushedsteel', metalness: 0.9, roughness: 0.2 });
  const warningRed    = M(0xdc2626, { emissive: 0xdc2626, emissiveIntensity: 2.0, roughness: 0.3 });
  const warningRedOff = M(0x3d0d0d, { emissive: 0x3d0d0d, emissiveIntensity: 0.1, roughness: 0.8 });
  const floodlightOn  = M(0xfff8e7, { emissive: 0xfff8e7, emissiveIntensity: 3.0, roughness: 0.1 });
  const floodlightOff = M(0x3d3830, { emissive: 0x1a1810, emissiveIntensity: 0.05, roughness: 0.9 });
  const consoleMat    = M(0x1a1a2e, { texType: 'carbon', roughness: 0.3, metalness: 0.4 });
  const screenMat     = M(0x001a00, { emissive: 0x00ff44, emissiveIntensity: 0.8, roughness: 0.1 });
  const buttonRed     = M(0xdc2626, { emissive: 0xdc2626, emissiveIntensity: 1.5, roughness: 0.2, metalness: 0.1 });
  const buttonRedGlow = M(0xff3333, { emissive: 0xff3333, emissiveIntensity: 4.0, roughness: 0.1, metalness: 0.05 });
  const glass         = M(0x88ccff, { transparent: true, opacity: 0.15, roughness: 0.05, metalness: 0.1, side: THREE.DoubleSide, depthWrite: false });
  const whitePaint    = M(0xffffff, { roughness: 0.6 });
  const hazardYellow  = M(0xfbbf24, { emissive: 0xfbbf24, emissiveIntensity: 0.5, roughness: 0.4 });
  const rust          = M(0x8b3d1a, { texType: 'redrock', roughness: 0.9 });

  // =========================================================================
  // PERIMETER WALL — solid reinforced concrete, 10 m high, 4 m thick
  // =========================================================================
  const wallX = (z, x0, x1, y0 = 0, y1 = WALL_H, mat = concrete) => {
    B(g, x1 - x0, y1 - y0, WALL_T, (x0 + x1) / 2, (y0 + y1) / 2, z, mat, { cast: true, recv: true });
    S(x0, x1, y0, y1, z - WALL_T / 2, z + WALL_T / 2, 'nuclear_wall', false);
  };
  const wallZ = (x, z0, z1, y0 = 0, y1 = WALL_H, mat = concrete) => {
    B(g, WALL_T, y1 - y0, z1 - z0, x, (y0 + y1) / 2, (z0 + z1) / 2, mat, { cast: true, recv: true });
    S(x - WALL_T / 2, x + WALL_T / 2, y0, y1, z0, z1, 'nuclear_wall', false);
  };

  // South wall with entrance gap at Z = +HD (50), gap from X = -6 to +6
  wallX(HD, -HW, -6);           // South wall west of gate
  wallX(HD, 6, HW);             // South wall east of gate
  // North wall
  wallX(-HD, -HW, HW);
  // West wall
  wallZ(-HW, -HD, HD);
  // East wall
  wallZ(HW, -HD, HD);

  // Wall top coping
  B(g, W, 0.5, WALL_T, 0, WALL_H + 0.25, HD, concreteDark, { cast: true, recv: true });
  B(g, W, 0.5, WALL_T, 0, WALL_H + 0.25, -HD, concreteDark, { cast: true, recv: true });
  B(g, WALL_T, 0.5, D, -HW, WALL_H + 0.25, 0, concreteDark, { cast: true, recv: true });
  B(g, WALL_T, 0.5, D, HW, WALL_H + 0.25, 0, concreteDark, { cast: true, recv: true });

  // Guard towers at corners
  for (const [tx, tz] of [[-HW, -HD], [HW, -HD], [-HW, HD], [HW, HD]]) {
    B(g, 4, 12, 4, tx, WALL_H + 6, tz, concreteDark, { cast: true, name: 'Guard tower' });
    B(g, 3.5, 0.3, 3.5, tx, WALL_H + 12.15, tz, steelDark, { cast: true });
    // Floodlight on each guard tower
    const fl = new THREE.Group();
    fl.position.set(tx, WALL_H + 11, tz);
    fl.userData.floodlight = true;
    fl.userData.initialOn = true;
    const flHead = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.2, 8), floodlightOn);
    flHead.position.set(0, -0.6, 0);
    flHead.rotation.x = -Math.PI / 4;
    fl.add(flHead);
    const flPole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.15, 2, 8), steelDark);
    flPole.position.set(0, -1, 0);
    fl.add(flPole);
    inn.add(fl);
  }

  // =========================================================================
  // ENTRANCE GATE — breakable chainlink fence gate (vehicle collision)
  // =========================================================================
  const gateGroup = new THREE.Group();
  gateGroup.position.set(0, 0, HD); // At south wall entrance
  gateGroup.userData.gate = true;
  gateGroup.userData.health = 100;
  gateGroup.userData.broken = false;
  inn.add(gateGroup);

  // Gate posts (concrete)
  B(gateGroup, 1, 11, 1, -6.5, 5.5, 0, concrete, { cast: true, recv: true });
  B(gateGroup, 1, 11, 1, 6.5, 5.5, 0, concrete, { cast: true, recv: true });
  S(-7, -6, 0, 11, -0.5, 0.5, 'gate_post', false);
  S(6, 7, 0, 11, -0.5, 0.5, 'gate_post', false);

  // Chainlink fence panels (breakable)
  const fencePanels = [];
  for (let i = 0; i < 3; i++) {
    const panel = new THREE.Group();
    panel.userData.fencePanel = true;
    panel.userData.index = i;
    // Left panel
    const leftMesh = new THREE.Mesh(
      new THREE.BoxGeometry(5.5, 10, 0.2),
      chainlink
    );
    leftMesh.position.set(-3.25, 5, -1.5);
    leftMesh.castShadow = true;
    leftMesh.receiveShadow = true;
    panel.add(leftMesh);
    // Right panel
    const rightMesh = new THREE.Mesh(
      new THREE.BoxGeometry(5.5, 10, 0.2),
      chainlink
    );
    rightMesh.position.set(3.25, 5, -1.5);
    rightMesh.castShadow = true;
    rightMesh.receiveShadow = true;
    panel.add(rightMesh);
    // Top crossbar
    const crossbar = new THREE.Mesh(
      new THREE.BoxGeometry(12, 0.3, 0.3),
      steelDark
    );
    crossbar.position.set(0, 10.15, -1.5);
    panel.add(crossbar);
    panel.position.set(0, 0, i * 0.5);
    gateGroup.add(panel);
    fencePanels.push(panel);
    S(-6, 6, 0, 10, -1.6, -1.4, 'gate_fence', true);
  }

  // Warning signs on gate
  neon(gateGroup, '⚠ RESTRICTED AREA ⚠', 0, 12, -2.5, '#0f172a', '#fbbf24', 4, 0.6);
  neon(gateGroup, 'AUTHORIZED VEHICLES ONLY', 0, 10.5, -2.5, '#0f172a', '#ffffff', 3, 0.4);

  // =========================================================================
  // COOLING TOWERS — Hyperboloid geometry (two towers)
  // =========================================================================
  function createHyperboloidGeometry(baseR, topR, height, segments = 32, rings = 20) {
    const geo = new THREE.BufferGeometry();
    const positions = [];
    const indices = [];
    const uvs = [];
    const normals = [];

    for (let r = 0; r <= rings; r++) {
      const v = r / rings;
      const y = v * height;
      const radius = baseR + (topR - baseR) * v * v; // Hyperboloid curve
      for (let s = 0; s <= segments; s++) {
        const u = s / segments;
        const angle = u * Math.PI * 2;
        const x = Math.cos(angle) * radius;
        const z = Math.sin(angle) * radius;
        positions.push(x, y, z);
        uvs.push(u, v);
        // Normal for hyperboloid
        const slope = 2 * (topR - baseR) * v;
        const nx = Math.cos(angle);
        const nz = Math.sin(angle);
        const ny = -slope;
        const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
        normals.push(nx / len, ny / len, nz / len);
      }
    }

    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segments; s++) {
        const a = r * (segments + 1) + s;
        const b = a + 1;
        const c = a + segments + 1;
        const d = c + 1;
        indices.push(a, c, b);
        indices.push(b, c, d);
      }
    }

    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    return geo;
  }

  const coolingTowerGeo = createHyperboloidGeometry(14, 7, 55);
  const coolingTowerMat = M(0xe8e8e8, { texType: 'concrete', repeatX: 8, repeatY: 40, roughness: 0.7, flatShading: false });

  // Tower 1 at (-25, 0)
  const tower1 = new THREE.InstancedMesh(coolingTowerGeo, coolingTowerMat, 1);
  const m1 = new THREE.Matrix4();
  m1.makeTranslation(-25, 27.5, 0);
  tower1.setMatrixAt(0, m1);
  tower1.instanceMatrix.needsUpdate = true;
  tower1.castShadow = true;
  tower1.receiveShadow = true;
  tower1.userData.studioName = 'Cooling Tower 1';
  inn.add(tower1);
  S(X - 39, X - 11, Y, Y + 55, Z - 14, Z + 14, 'cooling_tower', false);

  // Tower 2 at (+25, 0)
  const tower2 = new THREE.InstancedMesh(coolingTowerGeo, coolingTowerMat, 1);
  const m2 = new THREE.Matrix4();
  m2.makeTranslation(25, 27.5, 0);
  tower2.setMatrixAt(0, m2);
  tower2.instanceMatrix.needsUpdate = true;
  tower2.castShadow = true;
  tower2.receiveShadow = true;
  tower2.userData.studioName = 'Cooling Tower 2';
  inn.add(tower2);
  S(X + 11, X + 39, Y, Y + 55, Z - 14, Z + 14, 'cooling_tower', false);

  // Steam vents at top of cooling towers (emissive)
  for (const tx of [-25, 25]) {
    const steam = new THREE.Mesh(
      new THREE.CylinderGeometry(7, 9, 3, 16),
      M(0xffffff, { transparent: true, opacity: 0.15, emissive: 0xffffff, emissiveIntensity: 0.3 })
    );
    steam.position.set(tx, 56.5, 0);
    steam.userData.steamVent = true;
    inn.add(steam);
  }

  // =========================================================================
  // REACTOR CONTAINMENT DOME — Reinforced concrete, 32m diameter, 40m high
  // =========================================================================
  const domeRadius = 16;
  const domeHeight = 40;
  const domeGeo = new THREE.SphereGeometry(domeRadius, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2);
  const domeMat = M(0x9ca3af, { texType: 'concrete', repeatX: 16, repeatY: 12, roughness: 0.65, flatShading: false });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.position.set(0, domeHeight / 2, -15);
  dome.castShadow = true;
  dome.receiveShadow = true;
  dome.userData.studioName = 'Reactor Containment Dome';
  inn.add(dome);
  S(X - 16, X + 16, Y, Y + 40, Z - 31, Z + 1, 'reactor_dome', false);

  // Dome reinforcement rings
  for (let i = 1; i <= 5; i++) {
    const ringY = i * (domeHeight / 6);
    const ringR = domeRadius * Math.sin((i / 6) * Math.PI);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(ringR, 0.4, 8, 48),
      rebar
    );
    ring.position.set(0, ringY, -15);
    ring.rotation.x = Math.PI / 2;
    inn.add(ring);
  }

  // Warning beacons on dome (4x red strobes)
  const beaconPositions = [
    [0, domeHeight - 2, -15 + domeRadius - 1],
    [0, domeHeight - 2, -15 - domeRadius + 1],
    [domeRadius - 1, domeHeight - 2, -15],
    [-domeRadius + 1, domeHeight - 2, -15]
  ];
  const beacons = [];
  for (const [bx, by, bz] of beaconPositions) {
    const beacon = new THREE.Group();
    beacon.position.set(bx, by, bz);
    beacon.userData.beacon = true;
    beacon.userData.initialOn = true;
    const beaconLight = new THREE.Mesh(
      new THREE.SphereGeometry(0.8, 12, 8),
      warningRed
    );
    beacon.add(beaconLight);
    const beaconBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 0.6, 1, 8),
      steelDark
    );
    beaconBase.position.set(0, -0.9, 0);
    beacon.add(beaconBase);
    inn.add(beacon);
    beacons.push(beacon);
  }

  // Reactor label
  neon(inn, 'REACTOR UNIT 1', 0, 22, -15 + 17, '#0f172a', '#fbbf24', 6, 0.7);

  // =========================================================================
  // CONTROL ROOM BUILDING — 20×15×8 m at (0, -35)
  // =========================================================================
  const crW = 20, crD = 15, crH = 8;
  const crX = 0, crZ = -35;

  // Floor
  B(inn, crW, 0.3, crD, crX, 0.15, crZ, concrete, { recv: true, name: 'Control room floor' });
  S(X + crX - crW/2, X + crX + crW/2, Y, Y + 0.3, Z + crZ - crD/2, Z + crZ + crD/2, 'control_room_floor', true);

  // Walls
  B(inn, crW, crH, 0.4, crX, crH/2, crZ - crD/2, concrete, { cast: true, recv: true, name: 'Control room wall S' });
  B(inn, crW, crH, 0.4, crX, crH/2, crZ + crD/2, concrete, { cast: true, recv: true, name: 'Control room wall N' });
  B(inn, 0.4, crH, crD, crX - crW/2, crH/2, crZ, concrete, { cast: true, recv: true, name: 'Control room wall W' });
  B(inn, 0.4, crH, crD, crX + crW/2, crH/2, crZ, concrete, { cast: true, recv: true, name: 'Control room wall E' });
  S(X + crX - crW/2, X + crX + crW/2, Y, Y + crH, Z + crZ - crD/2, Z + crZ - crD/2 + 0.4, 'control_room_wall', false);
  S(X + crX - crW/2, X + crX + crW/2, Y, Y + crH, Z + crZ + crD/2 - 0.4, Z + crZ + crD/2, 'control_room_wall', false);
  S(X + crX - crW/2, X + crX - crW/2 + 0.4, Y, Y + crH, Z + crZ - crD/2, Z + crZ + crD/2, 'control_room_wall', false);
  S(X + crX + crW/2 - 0.4, X + crX + crW/2, Y, Y + crH, Z + crZ - crD/2, Z + crZ + crD/2, 'control_room_wall', false);

  // Windows on south wall (facing reactor)
  for (let i = 0; i < 5; i++) {
    const wx = crX - crW/2 + 2 + i * 3.6;
    B(inn, 2.8, 2.5, 0.12, wx, 3.5, crZ - crD/2 + 0.26, glass, { order: 3, name: 'Control room window' });
  }

  // Roof
  B(inn, crW + 0.8, 0.4, crD + 0.8, crX, crH + 0.2, crZ, concreteDark, { cast: true, recv: true, name: 'Control room roof' });

  // Entry door on east wall
  B(inn, 2.5, 3, 0.1, crX + crW/2 + 0.25, 1.5, crZ, steelDark, { cast: true, name: 'Control room door' });
  S(X + crX + crW/2, X + crX + crW/2 + 0.5, Y, Y + 3, Z + crZ - 1.25, Z + crZ + 1.25, 'control_room_door', true);

  // =========================================================================
  // CONTROL ROOM INTERIOR — Consoles, Light Switches, Big Red Button
  // =========================================================================
  // Main console row (facing windows/reactor)
  for (let i = 0; i < 4; i++) {
    const cx = crX - 7 + i * 4.7;
    // Console base
    B(inn, 3.5, 1.2, 1.5, cx, 0.6, crZ + 2, consoleMat, { cast: true, recv: true, name: 'Console base' });
    // Monitor screens
    for (let s = 0; s < 3; s++) {
      const sx = cx - 1.2 + s * 1.2;
      const screen = new THREE.Mesh(
        new THREE.BoxGeometry(1.0, 0.7, 0.05),
        screenMat
      );
      screen.position.set(sx, 2.2, crZ + 2.8);
      screen.userData.consoleScreen = true;
      screen.userData.index = i * 3 + s;
      inn.add(screen);
    }
    // Keyboard area
    B(inn, 2.5, 0.1, 0.8, cx, 1.35, crZ + 1.2, M(0x0a0a0a, { roughness: 0.9 }), { name: 'Keyboard' });
  }

  // Light Control Panel (west wall)
  const lightPanel = new THREE.Group();
  lightPanel.position.set(crX - crW/2 + 0.5, 1.5, crZ);
  lightPanel.userData.lightPanel = true;
  inn.add(lightPanel);

  B(lightPanel, 1.5, 2, 0.1, 0, 0, 0, consoleMat);
  neon(lightPanel, 'FACILITY LIGHTS', 0, 1.2, 0.15, '#0f172a', '#00ff44', 1.2, 0.35);
  
  // Floodlight toggle switch
  const floodSwitch = new THREE.Group();
  floodSwitch.position.set(-0.4, 0.2, 0.12);
  floodSwitch.userData.switch = 'floodlights';
  floodSwitch.userData.state = true;
  const switchBase = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.4, 0.15), steelDark);
  floodSwitch.add(switchBase);
  const switchToggle = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 0.2), M(0x00ff44, { emissive: 0x00ff44, emissiveIntensity: 1.0 }));
  switchToggle.position.set(0.15, 0, 0.18);
  floodSwitch.add(switchToggle);
  floodSwitch.userData.toggleMesh = switchToggle;
  lightPanel.add(floodSwitch);

  // Beacon toggle switch
  const beaconSwitch = new THREE.Group();
  beaconSwitch.position.set(0.4, 0.2, 0.12);
  beaconSwitch.userData.switch = 'beacons';
  beaconSwitch.userData.state = true;
  const switchBase2 = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.4, 0.15), steelDark);
  beaconSwitch.add(switchBase2);
  const switchToggle2 = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 0.2), M(0x00ff44, { emissive: 0x00ff44, emissiveIntensity: 1.0 }));
  switchToggle2.position.set(0.15, 0, 0.18);
  beaconSwitch.add(switchToggle2);
  beaconSwitch.userData.toggleMesh = switchToggle2;
  lightPanel.add(beaconSwitch);

  // Status indicator lights
  for (let i = 0; i < 2; i++) {
    const indicator = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.12, 0.05, 12),
      M(0x00ff44, { emissive: 0x00ff44, emissiveIntensity: 2.0 })
    );
    indicator.position.set(-0.4 + i * 0.8, -0.6, 0.15);
    indicator.userData.indicator = i === 0 ? 'floodlights' : 'beacons';
    indicator.userData.initialOn = true;
    lightPanel.add(indicator);
  }

  // BIG RED BUTTON — center of room, on pedestal
  const buttonPedestal = new THREE.Group();
  buttonPedestal.position.set(crX, 0, crZ + 4);
  inn.add(buttonPedestal);

  B(buttonPedestal, 1.5, 1.2, 1.5, 0, 0.6, 0, concreteDark, { cast: true, recv: true, name: 'Button pedestal' });
  B(buttonPedestal, 1.3, 0.1, 1.3, 0, 1.25, 0, hazardYellow, { name: 'Pedestal top' });

  const bigRedButton = new THREE.Group();
  bigRedButton.position.set(0, 1.4, 0);
  bigRedButton.userData.bigRedButton = true;
  bigRedButton.userData.armed = false;
  bigRedButton.userData.countdown = 0;
  buttonPedestal.add(bigRedButton);

  const buttonBase = new THREE.Mesh(
    new THREE.CylinderGeometry(0.35, 0.4, 0.3, 16),
    steelDark
  );
  bigRedButton.add(buttonBase);

  const buttonCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.28, 0.28, 0.15, 16),
    buttonRed
  );
  buttonCap.position.set(0, 0.22, 0);
  buttonCap.userData.buttonCap = true;
  bigRedButton.add(buttonCap);

  const buttonGlow = new THREE.Mesh(
    new THREE.SphereGeometry(0.35, 16, 12),
    buttonRedGlow
  );
  buttonGlow.position.set(0, 0.3, 0);
  buttonGlow.scale.set(1, 0.5, 1);
  buttonGlow.userData.buttonGlow = true;
  buttonGlow.visible = false;
  bigRedButton.add(buttonGlow);

  // Button label
  neon(buttonPedestal, 'EMERGENCY\nSCRAM', 0, 0.3, 0.9, '#0f172a', '#ffffff', 1.2, 0.35, { ry: Math.PI });

  // Warning stripes on pedestal
  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI / 2;
    const stripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 1.2, 0.02),
      hazardYellow
    );
    stripe.position.set(Math.cos(angle) * 0.75, 0.6, Math.sin(angle) * 0.75);
    stripe.rotation.y = angle;
    buttonPedestal.add(stripe);
  }

  // Emergency lighting (red strips)
  for (const [ex, ez] of [[-8, crZ + 2], [8, crZ + 2], [0, crZ - 6]]) {
    const emLight = new THREE.Mesh(
      new THREE.BoxGeometry(4, 0.15, 0.15),
      M(0xdc2626, { emissive: 0xdc2626, emissiveIntensity: 1.0 })
    );
    emLight.position.set(ex, crH - 0.5, ez);
    emLight.userData.emergencyLight = true;
    emLight.visible = false;
    inn.add(emLight);
  }

  // =========================================================================
  // PERIMETER FLOODLIGHTS — 8 poles at 15m height
  // =========================================================================
  const floodlights = [];
  const floodPositions = [
    [-HW + 2, HD - 2], [0, HD - 2], [HW - 2, HD - 2],
    [-HW + 2, -HD + 2], [HW - 2, -HD + 2],
    [-HW + 2, 0], [HW - 2, 0], [0, 0]
  ];
  for (const [fx, fz] of floodPositions) {
    const fl = new THREE.Group();
    fl.position.set(fx, 0, fz);
    fl.userData.floodlight = true;
    fl.userData.initialOn = true;
    inn.add(fl);

    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.3, 15, 8),
      steelDark
    );
    pole.position.set(0, 7.5, 0);
    fl.add(pole);

    const head = new THREE.Mesh(
      new THREE.ConeGeometry(1.2, 2.5, 8),
      floodlightOn
    );
    head.position.set(0, 15.5, 0);
    head.rotation.x = -Math.PI / 3;
    head.userData.floodHead = true;
    fl.add(head);

    floodlights.push(fl);
  }

  // =========================================================================
  // SITE GROUND — Concrete pad inside perimeter
  // =========================================================================
  B(g, W - WALL_T * 2, 0.2, D - WALL_T * 2, 0, 0.1, 0, concrete, { recv: true, name: 'Site concrete pad' });
  S(X - IN_X, X + IN_X, Y, Y + 0.2, Z - IN_Z, Z + IN_Z, 'site_pad', true);

  // Radiation warning signs on perimeter
  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    const sx = Math.cos(angle) * (IN_X - 2);
    const sz = Math.sin(angle) * (IN_Z - 2);
    const sign = new THREE.Group();
    sign.position.set(sx, 2, sz);
    sign.rotation.y = -angle;
    const signMesh = new THREE.Mesh(
      new THREE.BoxGeometry(2, 1.5, 0.1),
      M(0xfbbf24, { emissive: 0xfbbf24, emissiveIntensity: 0.3 })
    );
    sign.add(signMesh);
    const signText = new THREE.Mesh(
      new THREE.BoxGeometry(1.8, 0.4, 0.11),
      M(0x000000, { roughness: 0.9 })
    );
    signText.position.set(0, 0, 0.11);
    sign.add(signText);
    inn.add(sign);
  }

  // Materialise every batched static box
  batcher.flush();

  // =========================================================================
  // ZONES · MAP · CULL · RESERVATION
  // =========================================================================
  (aura.culls || (aura.culls = [])).push({ g: inn, x: X, z: Z, r: row.cullR ?? 180 });
  zone('NUCLEAR FACILITY — PERIMETER', X - IN_X, X + IN_X, Z - IN_Z, Z + IN_Z);
  zone('NUCLEAR FACILITY — REACTOR DOME', X - 16, X + 16, Z - 31, Z + 1);
  zone('NUCLEAR FACILITY — COOLING TOWERS', X - 39, X + 39, Z - 14, Z + 14);
  zone('NUCLEAR FACILITY — CONTROL ROOM', X + crX - crW/2, X + crX + crW/2, Z + crZ - crD/2, Z + crZ + crD/2);
  mapRect(X, Z, W, D, '#dc2626', '#fbbf24', true);
  reserveFootprint(X - HW - 2, X + HW + 2, Z - HD - 2, Z + HD + 2, 'landmark');

  return {
    object: g,
    boxes,
    interior: inn,
    gate: gateGroup,
    fencePanels,
    coolingTowers: [tower1, tower2],
    reactorDome: dome,
    beacons,
    floodlights,
    controlRoom: {
      lightPanel,
      floodSwitch,
      beaconSwitch,
      bigRedButton,
      buttonGlow,
      emergencyLights: inn.children.filter(c => c.userData.emergencyLight),
      consoleScreens: inn.children.filter(c => c.userData.consoleScreen)
    },
    steamVents: inn.children.filter(c => c.userData.steamVent),
    anchors: {
      gate: [X, Y, Z + HD],
      controlRoom: [X + crX, Y + 1.5, Z + crZ],
      reactorDome: [X, Y + 20, Z - 15],
      coolingTower1: [X - 25, Y + 27.5, Z],
      coolingTower2: [X + 25, Y + 27.5, Z]
    }
  };
}

export const NUCLEAR_BUILDERS = { nuclear_facility: buildNuclearFacility };
export default NUCLEAR_BUILDERS;
