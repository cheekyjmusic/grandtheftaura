// =============================================================================
// worldObjects/nuclearFacility.js — AURA COUNTY NUCLEAR GENERATING STATION
//
// Occupies a 120×100 m site at (50, 780) — former speedway location.
// Perimeter: 4 m thick buttressed reinforced concrete wall, 10 m high, with:
//   • 12 m South vehicle entrance guarded by a breakable double-wing chainlink gate
//   • Walkable structural concrete crack/breach in the West wall (Z = +18)
//
// LAYOUT (local space, +Z = south entrance, -Z = north research wing):
//   Perimeter wall:       ±60 X, ±50 Z, 10 m high, 4 m thick + buttresses
//   Entrance & Gate:      X ∈ [-6, +6] at Z = +50 (south face) + Guardhouse
//   West Wall Breach:     X = -60, Z ∈ [16.5, 19.5] (walkable fractured gap)
//   Cooling Tower 1 & 2:  Hyperboloid towers on V-strut bases at (±28, +8)
//   Reactor Containment:  29 m cylindrical drum + dome, 39 m high, at (0, -14)
//   Research & Control:   32×16×8 m multi-room facility at (0, -37) with 3
//                         motorized sliding blast doors, Airlock, Control Room,
//                         and Cherenkov Isotope Research Lab
//   Switchyards & Pipes:  East/West HV transformers & overhead coolant pipe bridges
// =============================================================================
import * as THREE from 'three';
import { aura, hooks, player } from '../state.js';
import { makeMat, worldRoot } from '../engine.js';
import { loadTexture } from '../assets.js';
import {
  UNIT_BOX, addSolidBox, flushInstances, makeBox, reserveFootprint,
  resolveMat, rngFor, xform
} from '../worldkit.js';
import { mapRect, neon, zone } from './shell.js';

const M = (hex, opts) => makeMat(hex, opts);

/**
 * Static box batcher — batches non-moving boxes by material and shadow flags.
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
  const PAD_H = 0.20;
  const rng = rngFor(row.id || 'nf/reactor');

  const g = new THREE.Group();
  g.position.set(X, Y, Z);
  g.userData.studioName = row.name || 'AURA COUNTY NUCLEAR GENERATING STATION';
  worldRoot.add(g);

  const inn = new THREE.Group();
  inn.userData.studioName = 'Nuclear facility interior';
  g.add(inn);

  const boxes = [];
  const floodlights = [];
  const slidingDoors = [];
  const batcher = makeBoxBatcher();

  const B = (p, w, h, d, lx, ly, lz, m, o = {}) =>
    Array.isArray(m) ? makeBox(p, w, h, d, lx, ly, lz, m, o) : batcher.add(p, w, h, d, lx, ly, lz, m, o);

  const S = (x0, x1, y0, y1, z0, z1, tag, climb) => {
    const sb = addSolidBox(X + x0, X + x1, Y + y0, Y + y1, Z + z0, Z + z1, tag, climb);
    boxes.push(sb);
    return sb;
  };

  // --- Textures & Materials ------------------------------------------------
  const concreteTex = loadTexture('assets/textures/concrete.png');
  if (concreteTex) {
    concreteTex.wrapS = THREE.RepeatWrapping;
    concreteTex.wrapT = THREE.RepeatWrapping;
  }

  const concrete       = M(0x7c8280, { map: concreteTex, texType: 'concrete', repeatX: 12, repeatY: 8, roughness: 0.85 });
  const concreteDark   = M(0x3a4042, { map: concreteTex, texType: 'concrete', repeatX: 8, repeatY: 6, roughness: 0.78 });
  const concreteLight  = M(0xa3aaa8, { map: concreteTex, texType: 'concrete', repeatX: 14, repeatY: 10, roughness: 0.72 });
  const asphalt        = M(0x25282c, { roughness: 0.92 });
  const tileFloor      = M(0x2b323b, { roughness: 0.45, metalness: 0.15 });
  const labFloor       = M(0xd1d9e0, { roughness: 0.35, metalness: 0.1 });
  const drywallClean   = M(0xc8cfd4, { roughness: 0.65 });
  const rebar          = M(0x4a4e52, { texType: 'brushedsteel', metalness: 0.85, roughness: 0.25 });
  const chainlink      = M(0x9aa3ab, { texType: 'chainlink', transparent: true, opacity: 0.55, metalness: 0.75, roughness: 0.28, side: THREE.DoubleSide });
  const steel          = resolveMat('steel');
  const steelDark      = M(0x23272b, { texType: 'brushedsteel', metalness: 0.9, roughness: 0.22 });
  const doorLeafMat    = M(0x374151, { texType: 'brushedsteel', metalness: 0.75, roughness: 0.3 });
  const pipeSilver     = M(0xb8c2cc, { texType: 'brushedsteel', metalness: 0.82, roughness: 0.28 });
  const pipeBlue       = M(0x1d4ed8, { metalness: 0.6, roughness: 0.35 });
  const warningRed     = M(0xdc2626, { emissive: 0xdc2626, emissiveIntensity: 2.2, roughness: 0.3 });
  const floodlightOn   = M(0xfff8e7, { emissive: 0xfff8e7, emissiveIntensity: 3.0, roughness: 0.1 });
  const greenLed       = M(0x10b981, { emissive: 0x10b981, emissiveIntensity: 2.0, roughness: 0.2 });
  const cherenkovBlue  = M(0x00d8ff, { emissive: 0x00b4ff, emissiveIntensity: 2.6, roughness: 0.15 });
  const ceilingLight   = M(0xe0f2fe, { emissive: 0xdbeafe, emissiveIntensity: 1.6, roughness: 0.2 });
  const consoleMat     = M(0x161b26, { texType: 'carbon', roughness: 0.32, metalness: 0.45 });
  const screenMat      = M(0x001a0d, { emissive: 0x00ff66, emissiveIntensity: 0.95, roughness: 0.1 });
  const screenBlueMat  = M(0x04182b, { emissive: 0x38bdf8, emissiveIntensity: 1.1, roughness: 0.1 });
  const buttonRed      = M(0xdc2626, { emissive: 0xdc2626, emissiveIntensity: 1.6, roughness: 0.2, metalness: 0.1 });
  const buttonRedGlow  = M(0xff3333, { emissive: 0xff3333, emissiveIntensity: 4.0, roughness: 0.1, metalness: 0.05 });
  const glass          = M(0x88ccff, { transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0.15, side: THREE.DoubleSide, depthWrite: false });
  const acrylicCover   = M(0xfef08a, { transparent: true, opacity: 0.32, roughness: 0.1, side: THREE.DoubleSide, depthWrite: false });
  const hazardYellow   = M(0xfbbf24, { emissive: 0xfbbf24, emissiveIntensity: 0.45, roughness: 0.4 });
  const ceramicBrown   = M(0x5c2d16, { roughness: 0.25, metalness: 0.1 });

  // =========================================================================
  // 1. PERIMETER WALL, WEST WALL BREACH, BUTTRESSES & GUARD TOWERS
  // =========================================================================
  // The collider is padded ~1.6 m beyond the visible wall on each face so the
  // player/camera can never be pressed flush into a 10 m opaque concrete face
  // (which fills the whole frustum and reads as a black screen until you leave).
  const WALL_PAD = 1.6;
  const wallX = (z, x0, x1, y0 = 0, y1 = WALL_H, mat = concrete) => {
    B(g, x1 - x0, y1 - y0, WALL_T, (x0 + x1) / 2, (y0 + y1) / 2, z, mat, { cast: true, recv: true });
    S(x0, x1, y0, y1, z - WALL_T / 2 - WALL_PAD, z + WALL_T / 2 + WALL_PAD, 'nuclear_wall', false);
  };
  const wallZ = (x, z0, z1, y0 = 0, y1 = WALL_H, mat = concrete) => {
    B(g, WALL_T, y1 - y0, z1 - z0, x, (y0 + y1) / 2, (z0 + z1) / 2, mat, { cast: true, recv: true });
    S(x - WALL_T / 2 - WALL_PAD, x + WALL_T / 2 + WALL_PAD, y0, y1, z0, z1, 'nuclear_wall', false);
  };

  const OUT_X = HW + WALL_T / 2; // 62

  // South wall spans full outer width [-62, -6] and [+6, +62] with 12m vehicle entrance gap
  wallX(HD, -OUT_X, -6);
  wallX(HD, 6, OUT_X);
  // North wall spans full outer width [-62, +62]
  wallX(-HD, -OUT_X, OUT_X);
  // East wall butts cleanly between North and South walls [-48, +48]
  wallZ(HW, -IN_Z, IN_Z);
  // Extend the east wall collider past the wall ends so the corner gap
  // (x > 62, z > 48) can't be slipped through.
  S(HW - WALL_T / 2 - WALL_PAD, HW + WALL_T / 2 + WALL_PAD, 0, WALL_H, -(IN_Z + WALL_PAD), IN_Z + WALL_PAD, 'nuclear_wall', false);

  // West wall (-HW = -60) with a walkable structural concrete crack/breach at Z ∈ [16.5, 19.5]
  const BREACH_Z0 = 16.5;
  const BREACH_Z1 = 19.5;
  const BREACH_H  = 3.4;
  wallZ(-HW, -IN_Z, BREACH_Z0);               // North segment [-48, 16.5]
  wallZ(-HW, BREACH_Z1, IN_Z);                // South segment [19.5, 48]
  wallZ(-HW, BREACH_Z0, BREACH_Z1, BREACH_H, WALL_H); // Cracked upper wall lintel [3.4, 10.0]

  // Walkable Breach Detailing (jagged fractured blocks, exposed bent rebar & flanking rubble)
  B(inn, 1.3, 1.5, 0.55, -61.2, 0.75, 16.78, concreteDark, { cast: true, recv: true });
  B(inn, 1.4, 1.4, 0.50, -59.8, 0.70, 16.75, concrete, { cast: true, recv: true });
  B(inn, 1.2, 1.2, 0.55, -58.7, 0.60, 16.78, concreteDark, { cast: true, recv: true });
  B(inn, 3.8, 0.9, 0.65, -60.0, 2.95, 16.82, concreteDark, { cast: true, recv: true });

  B(inn, 1.2, 1.4, 0.55, -61.3, 0.70, 19.22, concrete, { cast: true, recv: true });
  B(inn, 1.5, 1.3, 0.50, -59.9, 0.65, 19.25, concreteDark, { cast: true, recv: true });
  B(inn, 1.2, 1.5, 0.55, -58.7, 0.75, 19.22, concrete, { cast: true, recv: true });
  B(inn, 3.8, 0.9, 0.65, -60.0, 2.95, 19.18, concreteDark, { cast: true, recv: true });

  for (const [rx, ry, rz, rotY, rotZ] of [
    [-61.0, 1.6, 17.05, 0.25, 0.15],
    [-59.2, 2.1, 17.08, -0.2, -0.18],
    [-60.5, 3.1, 17.10, 0.15, 0.35],
    [-61.1, 1.8, 18.95, -0.25, 0.12],
    [-59.0, 2.3, 18.92, 0.22, -0.22],
    [-60.2, 3.0, 18.90, -0.15, 0.30]
  ]) {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.75, 6), rebar);
    rod.rotation.set(Math.PI / 2 + rotZ, rotY, 0);
    rod.position.set(rx, ry, rz);
    inn.add(rod);
  }

  B(inn, 1.4, 0.35, 1.2, -62.7, 0.175, 16.4, concreteDark, { cast: true, recv: true, ry: 0.2 });
  B(inn, 1.2, 0.28, 1.1, -62.5, 0.14, 19.6, concrete, { cast: true, recv: true, ry: -0.3 });
  B(inn, 1.3, 0.32, 1.2, -57.3, PAD_H + 0.16, 16.5, concreteDark, { cast: true, recv: true, ry: -0.25 });
  B(inn, 1.1, 0.26, 1.0, -57.4, PAD_H + 0.13, 19.5, concrete, { cast: true, recv: true, ry: 0.18 });

  // Wall top coping
  const COPING_H = 0.55;
  const COPING_Y = WALL_H + COPING_H / 2 + 0.005;
  const COPING_T = WALL_T + 0.4; // 4.4

  B(g, W + WALL_T + 0.4, COPING_H, COPING_T, 0, COPING_Y, -HD, concreteDark, { cast: true, recv: true });
  B(g, OUT_X + 0.2 - 6, COPING_H, COPING_T, -(OUT_X + 0.2 + 6) / 2, COPING_Y, HD, concreteDark, { cast: true, recv: true });
  B(g, OUT_X + 0.2 - 6, COPING_H, COPING_T, (OUT_X + 0.2 + 6) / 2, COPING_Y, HD, concreteDark, { cast: true, recv: true });
  const EW_COPING_D = (IN_Z - 0.2) * 2; // 95.6
  B(g, COPING_T, COPING_H, EW_COPING_D, -HW, COPING_Y, 0, concreteDark, { cast: true, recv: true });
  B(g, COPING_T, COPING_H, EW_COPING_D, HW, COPING_Y, 0, concreteDark, { cast: true, recv: true });

  // Perimeter structural buttresses every 12 m
  const BUTT_H = WALL_H - 0.04;
  for (let bx = -48; bx <= 48; bx += 12) {
    if (Math.abs(bx) > 9) {
      B(g, 1.2, BUTT_H, WALL_T + 1.2, bx, BUTT_H / 2, HD, concreteDark, { cast: true, recv: true });
    }
    B(g, 1.2, BUTT_H, WALL_T + 1.2, bx, BUTT_H / 2, -HD, concreteDark, { cast: true, recv: true });
  }
  for (let bz = -36; bz <= 36; bz += 12) {
    B(g, WALL_T + 1.2, BUTT_H, 1.2, -HW, BUTT_H / 2, bz, concreteDark, { cast: true, recv: true });
    B(g, WALL_T + 1.2, BUTT_H, 1.2, HW, BUTT_H / 2, bz, concreteDark, { cast: true, recv: true });
  }

  // Corner Guard Towers
  for (const [tx, tz] of [[-HW, -HD], [HW, -HD], [-HW, HD], [HW, HD]]) {
    B(g, 5.0, 21.5, 5.0, tx, 10.75, tz, concreteDark, { cast: true, name: 'Guard tower shaft' });
    S(tx - 2.5, tx + 2.5, 0, 21.5, tz - 2.5, tz + 2.5, 'guard_tower', false);
    B(g, 6.4, 0.4, 6.4, tx, 21.7, tz, steelDark, { cast: true });
    B(g, 6.8, 0.5, 6.8, tx, 24.5, tz, concreteDark, { cast: true });
    for (const [ox, oz] of [[-2.9, -2.9], [2.9, -2.9], [-2.9, 2.9], [2.9, 2.9]]) {
      B(g, 0.36, 2.35, 0.36, tx + ox, 23.08, tz + oz, steelDark, { cast: true });
    }
    B(g, 5.4, 2.2, 5.4, tx, 23.08, tz, glass, { order: 3 });

    const fl = new THREE.Group();
    fl.position.set(tx, 25.2, tz);
    fl.userData.floodlight = true;
    fl.userData.initialOn = true;
    const flHead = new THREE.Mesh(new THREE.ConeGeometry(0.7, 1.4, 8), floodlightOn.clone());
    flHead.position.set(0, 0.3, 0);
    flHead.rotation.x = Math.PI / 3;
    flHead.userData.floodHead = true;
    fl.add(flHead);
    const flPole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.15, 1.5, 8), steelDark);
    flPole.position.set(0, -0.3, 0);
    fl.add(flPole);
    inn.add(fl);
    floodlights.push(fl);
  }

  // =========================================================================
  // 2. ENTRANCE CHECKPOINT, GUARDHOUSE & BREAKABLE CHAIN-LINK FENCE GATE
  // =========================================================================
  B(g, IN_X * 2, PAD_H, IN_Z * 2, 0, PAD_H / 2, 0, concrete, { recv: true, name: 'Site concrete pad' });
  S(-IN_X, IN_X, 0, PAD_H, -IN_Z, IN_Z, 'site_pad', true);

  B(g, 11.8, 0.05, 58, 0, PAD_H + 0.025, 23, asphalt, { recv: true, name: 'Main access road' });
  for (let rz = -2; rz <= 48; rz += 6) {
    B(g, 0.24, 0.02, 2.8, 0, PAD_H + 0.06, rz, hazardYellow);
  }

  for (let bz = 14; bz <= 44; bz += 6) {
    B(g, 0.8, 1.1, 4.8, -7.2, PAD_H + 0.55, bz, concreteLight, { cast: true, recv: true });
    B(g, 0.8, 1.1, 4.8, 7.2, PAD_H + 0.55, bz, concreteLight, { cast: true, recv: true });
    S(-7.6, -6.8, PAD_H, PAD_H + 1.1, bz - 2.4, bz + 2.4, 'road_barrier', false);
    S(6.8, 7.6, PAD_H, PAD_H + 1.1, bz - 2.4, bz + 2.4, 'road_barrier', false);
  }

  const ghX = -11.5, ghZ = 43;
  B(inn, 4.8, 0.16, 4.2, ghX, PAD_H + 0.08, ghZ, concreteDark, { recv: true });
  B(inn, 4.6, 1.1, 4.0, ghX, PAD_H + 0.71, ghZ, concrete, { cast: true, recv: true });
  B(inn, 4.4, 1.6, 3.8, ghX, PAD_H + 2.06, ghZ, glass, { order: 3 });
  B(inn, 5.2, 0.35, 4.6, ghX, PAD_H + 3.04, ghZ, steelDark, { cast: true });
  B(inn, 3.2, 0.8, 0.8, ghX + 0.5, PAD_H + 1.35, ghZ, consoleMat);
  S(ghX - 2.4, ghX + 2.4, PAD_H, PAD_H + 3.25, ghZ - 2.1, ghZ + 2.1, 'guardhouse', false);

  B(g, 1.8, 11.4, 4.5, -6.7, 5.7, HD, concreteDark, { cast: true, recv: true });
  B(g, 1.8, 11.4, 4.5, 6.7, 5.7, HD, concreteDark, { cast: true, recv: true });
  B(g, 15.6, 1.3, 1.8, 0, 10.75, HD, steelDark, { cast: true });
  B(g, 15.6, 0.22, 1.9, 0, 9.98, HD, hazardYellow);
  S(-7.6, -5.8, 0, 11.4, HD - 2.25, HD + 2.25, 'gate_post', false);
  S(5.8, 7.6, 0, 11.4, HD - 2.25, HD + 2.25, 'gate_post', false);

  neon(g, 'AURA COUNTY NUCLEAR STATION — SECTOR 7', 0, 12.1, HD + 0.95, '#0f172a', '#fbbf24', 9.5, 0.85);
  neon(g, 'RESTRICTED AREA • AUTHORIZED VEHICLES ONLY', 0, 12.1, HD - 0.95, '#0f172a', '#ffffff', 9.0, 0.7, { ry: Math.PI });

  const gateGroup = new THREE.Group();
  gateGroup.position.set(0, PAD_H + 0.05, HD);
  gateGroup.userData.gate = true;
  gateGroup.userData.health = 100;
  gateGroup.userData.maxHealth = 100;
  gateGroup.userData.broken = false;
  inn.add(gateGroup);

  const gateSolidBox = S(-5.8, 5.8, PAD_H, 8.8, HD - 0.35, HD + 0.35, 'gate_fence', false);
  gateGroup.userData.solidBox = gateSolidBox;

  const fencePanels = [];

  function buildChainLinkGateWing(side) {
    const wing = new THREE.Group();
    wing.position.set(side * 5.75, 0, 0);
    wing.userData.fencePanel = true;
    wing.userData.side = side;

    const wingW = 5.70;
    const wingH = 8.4;
    const centerOffset = -side * (wingW / 2);

    const hingePost = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, wingH, 10), steelDark);
    hingePost.position.set(0, wingH / 2, 0);
    hingePost.castShadow = true;
    wing.add(hingePost);

    const latchPost = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, wingH, 10), steelDark);
    latchPost.position.set(-side * wingW, wingH / 2, 0);
    latchPost.castShadow = true;
    wing.add(latchPost);

    for (const ry of [0.25, wingH * 0.5, wingH - 0.15]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(wingW - 0.1, 0.18, 0.18), steelDark);
      rail.position.set(centerOffset, ry, 0);
      rail.castShadow = true;
      wing.add(rail);
    }

    const diagLen = Math.hypot(wingW - 0.2, wingH * 0.44);
    const diagAngle = Math.atan2(wingH * 0.44, wingW - 0.2) * side;
    const diag1 = new THREE.Mesh(new THREE.BoxGeometry(diagLen, 0.11, 0.11), rebar);
    diag1.position.set(centerOffset, wingH * 0.26, 0);
    diag1.rotation.z = diagAngle;
    wing.add(diag1);

    const diag2 = new THREE.Mesh(new THREE.BoxGeometry(diagLen, 0.11, 0.11), rebar);
    diag2.position.set(centerOffset, wingH * 0.74, 0);
    diag2.rotation.z = -diagAngle;
    wing.add(diag2);

    const meshPane = new THREE.Mesh(new THREE.BoxGeometry(wingW - 0.24, wingH - 0.4, 0.06), chainlink);
    meshPane.position.set(centerOffset, wingH / 2, 0);
    meshPane.castShadow = true;
    meshPane.receiveShadow = true;
    wing.add(meshPane);

    for (let bx = 0.6; bx < wingW; bx += 1.3) {
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.9, 0.08), rebar);
      arm.position.set(-side * bx, wingH + 0.35, 0.22);
      arm.rotation.x = 0.5;
      wing.add(arm);
    }
    const wireStrand = new THREE.Mesh(new THREE.BoxGeometry(wingW, 0.06, 0.35), rebar);
    wireStrand.position.set(centerOffset, wingH + 0.65, 0.35);
    wing.add(wireStrand);

    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.1, 0.12), hazardYellow);
    signBoard.position.set(centerOffset, 3.6, 0.12);
    wing.add(signBoard);

    const signStripe = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.45, 0.06), warningRed);
    signStripe.position.set(centerOffset, 3.6, 0.19);
    wing.add(signStripe);

    gateGroup.add(wing);
    fencePanels.push(wing);
  }

  buildChainLinkGateWing(-1);
  buildChainLinkGateWing(1);

  // =========================================================================
  // 3. COOLING TOWERS — Hyperboloid shells on V-strut colonnades
  // =========================================================================
  function createHyperboloidGeometry(baseR, throatR, topR, height, segments = 36, rings = 24) {
    const geo = new THREE.BufferGeometry();
    const positions = [];
    const indices = [];
    const uvs = [];
    const normals = [];
    const throatV = 0.72;

    for (let r = 0; r <= rings; r++) {
      const v = r / rings;
      const y = v * height;
      let radius;
      if (v <= throatV) {
        const t = (throatV - v) / throatV;
        radius = throatR + (baseR - throatR) * (t * t);
      } else {
        const t = (v - throatV) / (1 - throatV);
        radius = throatR + (topR - throatR) * (t * t);
      }

      for (let s = 0; s <= segments; s++) {
        const u = s / segments;
        const angle = u * Math.PI * 2;
        const x = Math.cos(angle) * radius;
        const z = Math.sin(angle) * radius;
        positions.push(x, y, z);
        uvs.push(u * 4, v * 6);

        const nx = Math.cos(angle);
        const nz = Math.sin(angle);
        const ny = v <= throatV ? 0.25 : -0.18;
        const len = Math.hypot(nx, ny, nz);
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

  const TOWER_BASE_Y = 5.5;
  const TOWER_SHELL_H = 51;
  const coolingTowerGeo = createHyperboloidGeometry(13.5, 7.2, 8.6, TOWER_SHELL_H);
  const coolingTowerMat = M(0xdcdad5, {
    map: concreteTex, texType: 'concrete', repeatX: 10, repeatY: 36,
    roughness: 0.72, side: THREE.DoubleSide
  });

  const coolingTowers = [];
  const towerPositions = [[-28, 8], [28, 8]];

  towerPositions.forEach(([tx, tz], idx) => {
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(14.5, 14.8, 1.6, 32), concreteDark);
    basin.position.set(tx, PAD_H + 0.8, tz);
    basin.castShadow = true;
    basin.receiveShadow = true;
    g.add(basin);

    const water = new THREE.Mesh(
      new THREE.CylinderGeometry(13.8, 13.8, 0.12, 28),
      M(0x0ea5e9, { emissive: 0x0284c7, emissiveIntensity: 0.45, roughness: 0.2 })
    );
    water.position.set(tx, PAD_H + 1.62, tz);
    g.add(water);

    const strutCount = 16;
    for (let s = 0; s < strutCount; s++) {
      const a0 = (s / strutCount) * Math.PI * 2;
      const a1 = ((s + 0.5) / strutCount) * Math.PI * 2;
      const sx = tx + Math.cos(a0) * 13.52;
      const sz = tz + Math.sin(a0) * 13.52;
      B(g, 0.56, TOWER_BASE_Y, 0.56, sx, TOWER_BASE_Y / 2 + 0.1, sz, concreteDark, {
        cast: true, ry: -a0, rz: 0.22
      });
      const sx2 = tx + Math.cos(a1) * 13.24;
      const sz2 = tz + Math.sin(a1) * 13.24;
      B(g, 0.48, TOWER_BASE_Y, 0.48, sx2, TOWER_BASE_Y / 2 + 0.1, sz2, concreteDark, {
        cast: true, ry: -a1, rz: -0.22
      });
    }

    const tower = new THREE.Mesh(coolingTowerGeo, coolingTowerMat.clone());
    tower.position.set(tx, TOWER_BASE_Y, tz);
    tower.castShadow = true;
    tower.receiveShadow = true;
    tower.userData.studioName = `Cooling Tower ${idx + 1}`;
    g.add(tower);
    coolingTowers.push(tower);

    const topRim = new THREE.Mesh(new THREE.TorusGeometry(8.65, 0.45, 8, 36), concreteDark);
    topRim.position.set(tx, TOWER_BASE_Y + TOWER_SHELL_H, tz);
    topRim.rotation.x = Math.PI / 2;
    g.add(topRim);

    S(tx - 13.8, tx + 13.8, PAD_H, TOWER_BASE_Y + TOWER_SHELL_H, tz - 13.8, tz + 13.8, 'cooling_tower', false);

    const steamOuter = new THREE.Mesh(
      new THREE.CylinderGeometry(9.5, 7.8, 6.5, 20),
      M(0xf8fafc, { transparent: true, opacity: 0.18, emissive: 0xffffff, emissiveIntensity: 0.25, depthWrite: false })
    );
    steamOuter.position.set(tx, TOWER_BASE_Y + TOWER_SHELL_H + 2.5, tz);
    steamOuter.userData.steamVent = true;
    g.add(steamOuter);

    const steamInner = new THREE.Mesh(
      new THREE.CylinderGeometry(6.5, 5.2, 9.0, 16),
      M(0xffffff, { transparent: true, opacity: 0.22, emissive: 0xe2e8f0, emissiveIntensity: 0.3, depthWrite: false })
    );
    steamInner.position.set(tx, TOWER_BASE_Y + TOWER_SHELL_H + 4.2, tz);
    steamInner.userData.steamVent = true;
    g.add(steamInner);
  });

  // =========================================================================
  // 4. REACTOR CONTAINMENT BUILDING — Cylindrical Drum + Reinforced Dome
  // =========================================================================
  const rxX = 0, rxZ = -14;
  const drumRadius = 14.5;
  const drumHeight = 24;
  const domeTopY = drumHeight + drumRadius; // 38.5 m

  const reactorGroup = new THREE.Group();
  reactorGroup.position.set(rxX, 0, rxZ);
  reactorGroup.userData.studioName = 'Reactor Containment Building';
  g.add(reactorGroup);

  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(15.6, 16.0, 2.2, 36), concreteDark);
  plinth.position.set(0, PAD_H + 1.1, 0);
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  reactorGroup.add(plinth);

  const drumGeo = new THREE.CylinderGeometry(drumRadius, drumRadius, drumHeight, 36, 1, true);
  const domeMat = M(0x9ca3af, {
    map: concreteTex, texType: 'concrete', repeatX: 18, repeatY: 14, roughness: 0.66
  });
  const drumMesh = new THREE.Mesh(drumGeo, domeMat);
  drumMesh.position.set(0, drumHeight / 2 + PAD_H, 0);
  drumMesh.castShadow = true;
  drumMesh.receiveShadow = true;
  reactorGroup.add(drumMesh);

  const domeGeo = new THREE.SphereGeometry(drumRadius, 36, 18, 0, Math.PI * 2, 0, Math.PI / 2);
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.position.set(0, drumHeight + PAD_H, 0);
  dome.castShadow = true;
  dome.receiveShadow = true;
  reactorGroup.add(dome);

  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2;
    const bx = Math.cos(angle) * (drumRadius + 0.35);
    const bz = Math.sin(angle) * (drumRadius + 0.35);
    B(g, 1.1, drumHeight - 0.1, 1.1, rxX + bx, drumHeight / 2 + PAD_H, rxZ + bz, concreteDark, {
      cast: true, ry: -angle
    });
  }

  for (const ringY of [8, 16, 24.0]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(drumRadius + 0.45, 0.38, 8, 48), rebar);
    ring.position.set(0, ringY + PAD_H, 0);
    ring.rotation.x = Math.PI / 2;
    reactorGroup.add(ring);
  }
  const catwalk = new THREE.Mesh(new THREE.TorusGeometry(drumRadius + 1.2, 0.18, 6, 48), steelDark);
  catwalk.position.set(0, 24.6 + PAD_H, 0);
  catwalk.rotation.x = Math.PI / 2;
  reactorGroup.add(catwalk);

  for (let d = 1; d <= 3; d++) {
    const frac = d / 4;
    const dy = drumHeight + PAD_H + Math.sin(frac * (Math.PI / 2)) * drumRadius;
    const dr = Math.cos(frac * (Math.PI / 2)) * drumRadius;
    const dRing = new THREE.Mesh(new THREE.TorusGeometry(dr + 0.15, 0.25, 8, 40), rebar);
    dRing.position.set(0, dy, 0);
    dRing.rotation.x = Math.PI / 2;
    reactorGroup.add(dRing);
  }
  const cupola = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.8, 2.2, 20), steelDark);
  cupola.position.set(0, domeTopY + PAD_H + 0.6, 0);
  reactorGroup.add(cupola);

  B(g, 4.6, 5.2, 2.4, rxX, PAD_H + 2.6, rxZ + drumRadius + 0.6, concreteDark, { cast: true });
  const hatchRing = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 0.5, 24), steelDark);
  hatchRing.rotation.x = Math.PI / 2;
  hatchRing.position.set(0, PAD_H + 2.6, drumRadius + 1.85);
  reactorGroup.add(hatchRing);
  const hatchDoor = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.45, 0.24, 24), hazardYellow);
  hatchDoor.rotation.x = Math.PI / 2;
  hatchDoor.position.set(0, PAD_H + 2.6, drumRadius + 2.12);
  reactorGroup.add(hatchDoor);

  S(rxX - 15.2, rxX + 15.2, PAD_H, domeTopY + PAD_H, rxZ - 15.2, rxZ + 15.2, 'reactor_dome', false);

  const beacons = [];
  const beaconRadius = 5.2;
  const beaconY = drumHeight + PAD_H + Math.sqrt(drumRadius * drumRadius - beaconRadius * beaconRadius) + 0.8;
  for (const [bx, bz] of [[0, beaconRadius], [0, -beaconRadius], [beaconRadius, 0], [-beaconRadius, 0]]) {
    const beacon = new THREE.Group();
    beacon.position.set(rxX + bx, beaconY, rxZ + bz);
    beacon.userData.beacon = true;
    beacon.userData.initialOn = true;

    const beaconLight = new THREE.Mesh(new THREE.SphereGeometry(0.65, 12, 8), warningRed.clone());
    beacon.add(beaconLight);

    const beaconBase = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, 1.2, 8), steelDark);
    beaconBase.position.set(0, -0.8, 0);
    beacon.add(beaconBase);

    g.add(beacon);
    beacons.push(beacon);
  }

  neon(g, 'REACTOR UNIT 01', rxX, 18.7, rxZ + drumRadius + 0.8, '#0f172a', '#fbbf24', 7.5, 0.95);
  neon(g, 'CONTAINMENT ZONE', rxX, 17.4, rxZ + drumRadius + 0.8, '#0f172a', '#ef4444', 6.5, 0.65);

  // =========================================================================
  // 5. OVERHEAD COOLANT PIPELINES & HIGH-VOLTAGE SWITCHYARDS
  // =========================================================================
  for (const dir of [-1, 1]) {
    const pipeLen = 14.5;
    const px = dir * 20.5;
    const pipeMain = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, pipeLen, 16), pipeSilver);
    pipeMain.rotation.z = Math.PI / 2;
    pipeMain.position.set(px, 6.2, -4);
    pipeMain.castShadow = true;
    inn.add(pipeMain);

    const pipeReturn = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, pipeLen, 16), pipeBlue);
    pipeReturn.rotation.z = Math.PI / 2;
    pipeReturn.position.set(px, 4.4, -4);
    pipeReturn.castShadow = true;
    inn.add(pipeReturn);

    for (const sx of [dir * 16.5, dir * 23.5]) {
      B(inn, 0.4, 7.0, 0.4, sx, PAD_H + 3.5, -5.2, steelDark, { cast: true });
      B(inn, 0.4, 7.0, 0.4, sx, PAD_H + 3.5, -2.8, steelDark, { cast: true });
      B(inn, 0.5, 0.4, 2.8, sx, PAD_H + 5.1, -4.0, steelDark, { cast: true });
    }
  }

  const headerPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 4.5, 16), pipeSilver);
  headerPipe.rotation.x = Math.PI / 2;
  headerPipe.position.set(-4.5, 5.4, -27.5);
  inn.add(headerPipe);

  for (const sx of [-48, 48]) {
    B(inn, 10, 0.16, 26, sx, PAD_H + 0.08, -16, concreteDark, { recv: true });
    const padTop = PAD_H + 0.16;
    for (let tz = -24; tz <= -8; tz += 8) {
      B(inn, 4.2, 3.6, 3.2, sx, padTop + 1.8, tz, steelDark, { cast: true, recv: true });
      B(inn, 4.6, 2.6, 0.4, sx, padTop + 1.8, tz + 1.82, rebar, { cast: true });
      B(inn, 4.6, 2.6, 0.4, sx, padTop + 1.8, tz - 1.82, rebar, { cast: true });
      for (const bx of [-1.2, 0, 1.2]) {
        const bushing = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 1.6, 10), ceramicBrown);
        bushing.position.set(sx + bx, padTop + 4.4, tz);
        inn.add(bushing);
      }
      S(sx - 2.3, sx + 2.3, padTop, padTop + 4.0, tz - 2.1, tz + 2.1, 'transformer', false);
    }
    B(inn, 0.45, 9.2, 0.45, sx - 3.8, padTop + 4.6, -16, steelDark, { cast: true });
    B(inn, 0.45, 9.2, 0.45, sx + 3.8, padTop + 4.6, -16, steelDark, { cast: true });
    B(inn, 8.4, 0.45, 0.45, sx, padTop + 9.0, -16, steelDark, { cast: true });
  }

  B(inn, 8.6, 0.25, 4.4, -47, PAD_H + 0.125, 28, concreteDark, { cast: true, recv: true });
  B(inn, 7.8, 3.2, 3.6, -47, PAD_H + 0.25 + 1.6, 28, steelDark, { cast: true });
  S(-51.3, -42.7, PAD_H, PAD_H + 3.45, 25.8, 30.2, 'diesel_generator', false);

  for (const tz of [19, 35]) {
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 6.2, 20), pipeSilver);
    tank.position.set(-48, PAD_H + 3.1, tz);
    tank.castShadow = true;
    inn.add(tank);
    S(-49.7, -46.3, PAD_H, PAD_H + 6.2, tz - 1.7, tz + 1.7, 'coolant_tank', false);
  }

  // =========================================================================
  // 6. NUCLEAR RESEARCH & CONTROL FACILITY (32×16×8 m at (0, -37))
  // =========================================================================
  const crW = 32, crD = 16, crH = 8;
  const crX = 0, crZ = -37;
  const xWest = crX - crW / 2; // -16
  const xEast = crX + crW / 2; // +16
  const zNorth = crZ - crD / 2; // -45
  const zSouth = crZ + crD / 2; // -29
  const SLAB_TOP = PAD_H + 0.10; // 0.30
  const FLOOR_TOP = SLAB_TOP + 0.04; // 0.34

  B(inn, crW + 0.6, 0.10, crD + 0.6, crX, PAD_H + 0.05, crZ, concreteDark, { recv: true });

  B(inn, 7.55, 0.04, 15.5, 11.975, SLAB_TOP + 0.02, crZ, concreteLight, { recv: true, name: 'Airlock floor' });
  B(inn, 13.6, 0.04, 15.5, 1.0, SLAB_TOP + 0.02, crZ, tileFloor, { recv: true, name: 'Control room floor' });
  B(inn, 9.55, 0.04, 15.5, -10.975, SLAB_TOP + 0.02, crZ, labFloor, { recv: true, name: 'Research lab floor' });
  S(xWest, xEast, 0, FLOOR_TOP, zNorth, zSouth, 'facility_floor', true);

  B(inn, crW + 1.0, 0.45, crD + 1.0, crX, crH + 0.225, crZ, concreteDark, { cast: true, recv: true, name: 'Facility roof' });
  B(inn, crW + 1.16, 0.30, 0.10, crX, crH + 0.225, zNorth - 0.53, hazardYellow);
  B(inn, crW + 1.16, 0.30, 0.10, crX, crH + 0.225, zSouth + 0.53, hazardYellow);
  B(inn, 0.10, 0.30, crD + 1.0, xWest - 0.53, crH + 0.225, crZ, hazardYellow);
  B(inn, 0.10, 0.30, crD + 1.0, xEast + 0.53, crH + 0.225, crZ, hazardYellow);

  for (const hx of [-9, 0, 9]) {
    B(inn, 3.6, 1.4, 2.8, hx, crH + 0.45 + 0.7, crZ, steelDark, { cast: true });
  }

  const EXT_WALL_H = crH - SLAB_TOP;
  const EXT_WALL_Y = SLAB_TOP + EXT_WALL_H / 2;

  B(inn, crW + 0.5, EXT_WALL_H, 0.5, crX, EXT_WALL_Y, zNorth, concrete, { cast: true, recv: true });
  S(xWest - 0.25, xEast + 0.25, SLAB_TOP, crH, zNorth - 0.25, zNorth + 0.25, 'facility_wall', false);

  B(inn, 0.5, EXT_WALL_H, crD - 0.5, xWest, EXT_WALL_Y, crZ, concrete, { cast: true, recv: true });
  S(xWest - 0.25, xWest + 0.25, SLAB_TOP, crH, zNorth + 0.25, zSouth - 0.25, 'facility_wall', false);

  B(inn, crW + 0.5, 1.70, 0.5, crX, SLAB_TOP + 0.85, zSouth, concrete, { cast: true, recv: true });
  B(inn, crW + 0.5, 2.60, 0.5, crX, 5.4 + 1.30, zSouth, concrete, { cast: true, recv: true });
  S(xWest - 0.25, xEast + 0.25, SLAB_TOP, 2.0, zSouth - 0.25, zSouth + 0.25, 'facility_wall', false);
  S(xWest - 0.25, xEast + 0.25, 5.4, crH, zSouth - 0.25, zSouth + 0.25, 'facility_wall', false);

  const mullionXs = [-16, -12, -8, -4, 0, 4, 8, 12, 16];
  for (let i = 0; i < mullionXs.length; i++) {
    const wx = mullionXs[i];
    if (i > 0 && i < mullionXs.length - 1) {
      B(inn, 0.45, 3.4, 0.54, wx, 3.7, zSouth, concreteDark, { cast: true });
      S(wx - 0.22, wx + 0.22, 2.0, 5.4, zSouth - 0.25, zSouth + 0.25, 'window_mullion', false);
    }
    if (i < mullionXs.length - 1) {
      const nextX = mullionXs[i + 1];
      const paneW = (nextX - wx) - 0.46;
      const paneX = (wx + nextX) / 2;
      B(inn, paneW, 3.38, 0.10, paneX, 3.7, zSouth, glass, { order: 3, name: 'Reactor observation glass' });
    }
  }

  // East exterior wall with 3.2m wide × 3.3m tall entry doorway at Z = -37
  B(inn, 0.5, EXT_WALL_H, 6.15, xEast, EXT_WALL_Y, -41.675, concrete, { cast: true, recv: true });
  B(inn, 0.5, EXT_WALL_H, 6.15, xEast, EXT_WALL_Y, -32.325, concrete, { cast: true, recv: true });
  B(inn, 0.5, crH - 3.6, 3.2, xEast, 3.6 + (crH - 3.6) / 2, -37.0, concrete, { cast: true, recv: true });
  S(xEast - 0.25, xEast + 0.25, SLAB_TOP, crH, -44.75, -38.6, 'facility_wall', false);
  S(xEast - 0.25, xEast + 0.25, SLAB_TOP, crH, -35.4, -29.25, 'facility_wall', false);
  S(xEast - 0.25, xEast + 0.25, 3.6, crH, -38.6, -35.4, 'facility_wall', false);

  B(inn, 3.4, 0.10, 5.6, xEast + 1.95, PAD_H + 0.05, -37, concreteDark, { recv: true });
  B(inn, 3.2, 0.26, 5.8, xEast + 1.85, 4.15, -37, steelDark, { cast: true });
  B(inn, 3.22, 0.12, 5.82, xEast + 1.85, 3.96, -37, hazardYellow);
  neon(inn, 'NUCLEAR RESEARCH & CONTROL', xEast + 3.5, 4.65, -37, '#0f172a', '#00ff66', 4.8, 0.55, { ry: Math.PI / 2 });

  const PART_H = crH - FLOOR_TOP;
  const PART_Y = FLOOR_TOP + PART_H / 2;

  B(inn, 0.4, PART_H, 6.25, 8.0, PART_Y, -41.625, drywallClean, { cast: true, recv: true });
  B(inn, 0.4, PART_H, 6.25, 8.0, PART_Y, -32.375, drywallClean, { cast: true, recv: true });
  B(inn, 0.4, crH - 3.4, 3.0, 8.0, 3.4 + (crH - 3.4) / 2, -37.0, drywallClean, { cast: true, recv: true });
  S(7.8, 8.2, FLOOR_TOP, crH, -44.75, -38.5, 'interior_wall', false);
  S(7.8, 8.2, FLOOR_TOP, crH, -35.5, -29.25, 'interior_wall', false);
  S(7.8, 8.2, 3.4, crH, -38.5, -35.5, 'interior_wall', false);

  B(inn, 0.4, 1.0, 6.25, -6.0, FLOOR_TOP + 0.5, -41.625, drywallClean, { cast: true, recv: true });
  B(inn, 0.4, 4.26, 6.25, -6.0, 3.74 + 2.13, -41.625, drywallClean, { cast: true, recv: true });
  B(inn, 0.10, 2.38, 5.2, -6.0, 2.54, -41.625, glass, { order: 3 });

  B(inn, 0.4, 1.0, 6.25, -6.0, FLOOR_TOP + 0.5, -32.375, drywallClean, { cast: true, recv: true });
  B(inn, 0.4, 4.26, 6.25, -6.0, 3.74 + 2.13, -32.375, drywallClean, { cast: true, recv: true });
  B(inn, 0.10, 2.38, 5.2, -6.0, 2.54, -32.375, glass, { order: 3 });

  B(inn, 0.4, crH - 3.4, 3.0, -6.0, 3.4 + (crH - 3.4) / 2, -37.0, drywallClean, { cast: true, recv: true });

  S(-6.2, -5.8, FLOOR_TOP, crH, -44.75, -38.5, 'interior_wall', false);
  S(-6.2, -5.8, FLOOR_TOP, crH, -35.5, -29.25, 'interior_wall', false);
  S(-6.2, -5.8, 3.4, crH, -38.5, -35.5, 'interior_wall', false);

  // =========================================================================
  // 7. MOTORIZED SLIDING BLAST DOORS (3 Double-Leaf Doors)
  // =========================================================================
  function createSlidingDoor({ id, name, lx, ly, lz, openingW, doorH, thickness = 0.20, wallThick = 0.40 }) {
    const doorGroup = new THREE.Group();
    doorGroup.position.set(lx, ly, lz);
    doorGroup.userData.slidingDoor = id;
    inn.add(doorGroup);

    const jambDepth = 0.16;
    const jambWidth = wallThick + 0.08;
    const clearW = openingW - jambDepth * 2;
    const clearH = doorH - 0.14;

    B(inn, jambWidth, doorH, jambDepth, lx, ly + doorH / 2, lz - openingW / 2 + jambDepth / 2, steelDark, { cast: true });
    B(inn, jambWidth, doorH, jambDepth, lx, ly + doorH / 2, lz + openingW / 2 - jambDepth / 2, steelDark, { cast: true });
    B(inn, jambWidth + 0.06, 0.30, openingW + 2.6, lx, ly + doorH + 0.15, lz, steelDark, { cast: true });

    const statusMeshes = [];
    const ledOffset = (jambWidth + 0.06) / 2 + 0.02;
    for (const sideX of [-ledOffset, ledOffset]) {
      const led = new THREE.Mesh(
        new THREE.BoxGeometry(0.03, 0.12, openingW * 0.82),
        greenLed.clone()
      );
      led.position.set(sideX, doorH + 0.15, 0);
      doorGroup.add(led);
      statusMeshes.push(led);
    }

    const leafW = clearW / 2;
    const closedOffset = leafW / 2 + 0.01;
    const slideDistance = leafW * 0.90;

    function buildDoorLeaf(side) {
      const leaf = new THREE.Group();
      leaf.position.set(0, clearH / 2, side * closedOffset);
      leaf.userData.slidingDoor = id;

      const panel = new THREE.Mesh(
        new THREE.BoxGeometry(thickness, clearH - 0.04, leafW - 0.02),
        doorLeafMat
      );
      panel.castShadow = true;
      panel.receiveShadow = true;
      panel.userData.slidingDoor = id;
      leaf.add(panel);

      const edgeTrim = new THREE.Mesh(
        new THREE.BoxGeometry(thickness + 0.03, clearH - 0.02, 0.10),
        steelDark
      );
      edgeTrim.position.set(0, 0, -side * (leafW / 2 - 0.05));
      leaf.add(edgeTrim);

      const kickplate = new THREE.Mesh(
        new THREE.BoxGeometry(thickness + 0.02, 0.30, leafW - 0.14),
        hazardYellow
      );
      kickplate.position.set(0, -clearH / 2 + 0.20, side * 0.04);
      leaf.add(kickplate);

      const windowGlass = new THREE.Mesh(
        new THREE.BoxGeometry(thickness + 0.04, 1.0, 0.26),
        glass
      );
      windowGlass.position.set(0, 0.35, -side * 0.25);
      leaf.add(windowGlass);

      doorGroup.add(leaf);
      return leaf;
    }

    const leftLeaf = buildDoorLeaf(-1);
    const rightLeaf = buildDoorLeaf(1);

    const closedBounds = {
      left: {
        x0: X + lx - thickness / 2, x1: X + lx + thickness / 2,
        y0: Y + ly, y1: Y + ly + clearH,
        z0: Z + lz - clearW / 2, z1: Z + lz
      },
      right: {
        x0: X + lx - thickness / 2, x1: X + lx + thickness / 2,
        y0: Y + ly, y1: Y + ly + clearH,
        z0: Z + lz, z1: Z + lz + clearW / 2
      }
    };

    const leftSolid = S(
      lx - thickness / 2, lx + thickness / 2,
      ly, ly + clearH,
      lz - clearW / 2, lz,
      `sliding_door_${id}`, false
    );
    const rightSolid = S(
      lx - thickness / 2, lx + thickness / 2,
      ly, ly + clearH,
      lz, lz + clearW / 2,
      `sliding_door_${id}`, false
    );

    const doorData = {
      id,
      name,
      group: doorGroup,
      leftLeaf,
      rightLeaf,
      leftSolid,
      rightSolid,
      closedBounds,
      collidersRemoved: false,
      statusMeshes,
      worldPos: [X + lx, Y + ly, Z + lz],
      localPos: [lx, ly, lz],
      leafWidth: leafW,
      doorH: clearH,
      thickness,
      closedOffset,
      slideDistance,
      openProgress: 0,
      targetOpen: 0,
      locked: false,
      manualOpenTimer: 0
    };

    slidingDoors.push(doorData);
    return doorData;
  }

  createSlidingDoor({
    id: 'main_entrance',
    name: 'Facility Exterior Blast Door',
    lx: 16.0, ly: SLAB_TOP, lz: -37.0,
    openingW: 3.2, doorH: 3.3, thickness: 0.24, wallThick: 0.50
  });

  createSlidingDoor({
    id: 'control_airlock',
    name: 'Control Room Security Airlock',
    lx: 8.0, ly: FLOOR_TOP, lz: -37.0,
    openingW: 3.0, doorH: 3.06, thickness: 0.20, wallThick: 0.40
  });

  createSlidingDoor({
    id: 'research_lab',
    name: 'Isotope Research Lab Door',
    lx: -6.0, ly: FLOOR_TOP, lz: -37.0,
    openingW: 3.0, doorH: 3.06, thickness: 0.20, wallThick: 0.40
  });

  // =========================================================================
  // 8. INTERIOR ROOM 1 — SECURITY AIRLOCK & DECONTAMINATION VESTIBULE
  // =========================================================================
  for (const pz of [-38.5, -35.5]) {
    B(inn, 0.55, 2.8, 0.55, 13.5, FLOOR_TOP + 1.4, pz, steelDark, { cast: true });
    const scanStrip = new THREE.Mesh(new THREE.BoxGeometry(0.58, 2.2, 0.14), greenLed);
    scanStrip.position.set(13.5, FLOOR_TOP + 1.4, pz);
    inn.add(scanStrip);
  }
  B(inn, 0.65, 0.35, 3.6, 13.5, FLOOR_TOP + 2.98, -37.0, steelDark, { cast: true });
  neon(inn, 'RADIATION SCANNER', 13.5, FLOOR_TOP + 3.4, -37.0, '#0f172a', '#10b981', 2.6, 0.35, { ry: Math.PI / 2 });

  for (let lx = 9.4; lx <= 14.6; lx += 1.04) {
    B(inn, 0.96, 2.4, 0.75, lx, FLOOR_TOP + 1.2, -44.2, pipeBlue, { cast: true, recv: true });
  }
  S(8.9, 15.1, FLOOR_TOP, FLOOR_TOP + 2.4, -44.6, -43.8, 'hazmat_lockers', false);

  B(inn, 3.4, 0.08, 2.4, 12.2, FLOOR_TOP + 0.04, -30.6, hazardYellow);
  B(inn, 3.4, 2.6, 0.12, 12.2, FLOOR_TOP + 1.38, -31.8, glass, { order: 3 });
  B(inn, 0.2, 2.6, 2.4, 10.5, FLOOR_TOP + 1.38, -30.6, steelDark, { cast: true });

  // =========================================================================
  // 9. INTERIOR ROOM 2 — MAIN REACTOR CONTROL ROOM (X ∈ [-6, +8])
  // =========================================================================
  const consoleScreens = [];

  for (const lx of [-11.0, 1.0, 12.0]) {
    for (const lz of [-41.0, -33.0]) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.08, 1.6), ceilingLight);
      panel.position.set(lx, crH - 0.05, lz);
      inn.add(panel);
    }
  }

  for (let i = 0; i < 4; i++) {
    const cx = -3.8 + i * 3.1;
    const cz = -32.2;
    B(inn, 2.8, 1.04, 1.35, cx, FLOOR_TOP + 0.52, cz, consoleMat, { cast: true, recv: true, name: 'SCADA console' });
    B(inn, 2.6, 0.06, 0.65, cx, FLOOR_TOP + 1.07, cz - 0.35, M(0x090d14, { roughness: 0.85 }));

    for (let s = 0; s < 2; s++) {
      const sx = cx - 0.65 + s * 1.3;
      const screen = new THREE.Mesh(
        new THREE.BoxGeometry(1.1, 0.68, 0.06),
        (i + s) % 2 === 0 ? screenMat.clone() : screenBlueMat.clone()
      );
      screen.position.set(sx, FLOOR_TOP + 1.55, cz + 0.25);
      screen.rotation.x = -0.22;
      screen.userData.consoleScreen = true;
      screen.userData.index = i * 2 + s;
      inn.add(screen);
      consoleScreens.push(screen);
    }

    B(inn, 0.14, 0.46, 0.14, cx, FLOOR_TOP + 0.23, cz - 1.35, steelDark);
    B(inn, 0.65, 0.10, 0.65, cx, FLOOR_TOP + 0.51, cz - 1.35, steelDark, { cast: true });
    B(inn, 0.62, 0.72, 0.10, cx, FLOOR_TOP + 0.92, cz - 1.62, consoleMat, { cast: true });
  }
  S(-5.2, 6.8, FLOOR_TOP, FLOOR_TOP + 1.1, -32.9, -31.5, 'scada_consoles', false);

  B(inn, 8.4, 3.4, 0.24, 1.0, 3.6, -44.62, consoleMat, { cast: true });
  const mimicScreen = new THREE.Mesh(new THREE.BoxGeometry(7.8, 2.8, 0.06), screenBlueMat.clone());
  mimicScreen.position.set(1.0, 3.6, -44.46);
  mimicScreen.userData.consoleScreen = true;
  inn.add(mimicScreen);
  consoleScreens.push(mimicScreen);
  neon(inn, 'REACTOR CORE TELEMETRY & COOLANT LOOP', 1.0, 5.65, -44.45, '#0f172a', '#38bdf8', 7.6, 0.55);

  const lightPanel = new THREE.Group();
  lightPanel.position.set(6.2, 1.85, -44.64);
  lightPanel.userData.lightPanel = true;
  inn.add(lightPanel);

  B(lightPanel, 1.8, 2.2, 0.20, 0, 0, 0, consoleMat, { cast: true });
  neon(lightPanel, 'FACILITY POWER', 0, 1.35, 0.12, '#0f172a', '#00ff66', 1.7, 0.35);

  const floodSwitch = new THREE.Group();
  floodSwitch.position.set(-0.45, 0.25, 0.14);
  floodSwitch.userData.switch = 'floodlights';
  floodSwitch.userData.state = true;
  floodSwitch.add(new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.45, 0.15), steelDark));
  const switchToggle = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.32, 0.22),
    M(0x00ff44, { emissive: 0x00ff44, emissiveIntensity: 1.2 })
  );
  switchToggle.position.set(0.15, 0, 0.18);
  floodSwitch.add(switchToggle);
  floodSwitch.userData.toggleMesh = switchToggle;
  lightPanel.add(floodSwitch);

  const beaconSwitch = new THREE.Group();
  beaconSwitch.position.set(0.45, 0.25, 0.14);
  beaconSwitch.userData.switch = 'beacons';
  beaconSwitch.userData.state = true;
  beaconSwitch.add(new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.45, 0.15), steelDark));
  const switchToggle2 = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.32, 0.22),
    M(0x00ff44, { emissive: 0x00ff44, emissiveIntensity: 1.2 })
  );
  switchToggle2.position.set(0.15, 0, 0.18);
  beaconSwitch.add(switchToggle2);
  beaconSwitch.userData.toggleMesh = switchToggle2;
  lightPanel.add(beaconSwitch);

  for (let i = 0; i < 2; i++) {
    const indicator = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.12, 0.06, 12),
      M(0x00ff44, { emissive: 0x00ff44, emissiveIntensity: 2.0 })
    );
    indicator.rotation.x = Math.PI / 2;
    indicator.position.set(-0.45 + i * 0.9, -0.55, 0.14);
    indicator.userData.indicator = i === 0 ? 'floodlights' : 'beacons';
    indicator.userData.initialOn = true;
    lightPanel.add(indicator);
  }

  const buttonPedestal = new THREE.Group();
  buttonPedestal.position.set(1.0, FLOOR_TOP, -37.0);
  inn.add(buttonPedestal);

  B(buttonPedestal, 1.5, 1.14, 1.5, 0, 0.57, 0, concreteDark, { cast: true, recv: true });
  B(buttonPedestal, 1.35, 0.10, 1.35, 0, 1.19, 0, hazardYellow);
  S(0.25, 1.75, FLOOR_TOP, FLOOR_TOP + 1.55, -37.75, -36.25, 'scram_pedestal', false);

  const bigRedButton = new THREE.Group();
  bigRedButton.position.set(0, 1.34, 0);
  bigRedButton.userData.bigRedButton = true;
  bigRedButton.userData.armed = false;
  bigRedButton.userData.countdown = 0;
  buttonPedestal.add(bigRedButton);

  const buttonBase = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 0.24, 18), steelDark);
  bigRedButton.add(buttonBase);

  const buttonCap = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.16, 18), buttonRed.clone());
  buttonCap.position.set(0, 0.20, 0);
  buttonCap.userData.buttonCap = true;
  bigRedButton.add(buttonCap);

  const safetyCover = new THREE.Group();
  safetyCover.position.set(0, 0.30, -0.34);
  const coverDome = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.26, 0.68), acrylicCover);
  coverDome.position.set(0, 0.08, 0.34);
  safetyCover.add(coverDome);
  bigRedButton.add(safetyCover);
  bigRedButton.userData.safetyCover = safetyCover;

  const buttonGlow = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 12), buttonRedGlow.clone());
  buttonGlow.position.set(0, 0.26, 0);
  buttonGlow.scale.set(1, 0.55, 1);
  buttonGlow.userData.buttonGlow = true;
  buttonGlow.visible = false;
  bigRedButton.add(buttonGlow);

  neon(buttonPedestal, 'EMERGENCY SCRAM', 0, 0.72, 0.78, '#0f172a', '#ef4444', 1.35, 0.32);

  // =========================================================================
  // 10. INTERIOR ROOM 3 — NUCLEAR PHYSICS & ISOTOPE RESEARCH LAB (X ∈ [-16, -6])
  // =========================================================================
  const labX = -11.0, labZ = -37.0;

  const coreChamber = new THREE.Group();
  coreChamber.position.set(labX, FLOOR_TOP, labZ);
  coreChamber.userData.cherenkovChamber = true;
  inn.add(coreChamber);

  const chamberBase = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.9, 0.9, 24), steelDark);
  chamberBase.position.set(0, 0.45, 0);
  chamberBase.castShadow = true;
  coreChamber.add(chamberBase);

  const chamberCollar = new THREE.Mesh(new THREE.TorusGeometry(1.72, 0.14, 8, 24), hazardYellow);
  chamberCollar.rotation.x = Math.PI / 2;
  chamberCollar.position.set(0, 0.92, 0);
  coreChamber.add(chamberCollar);

  const chamberGlass = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.55, 2.8, 24, 1, true), glass);
  chamberGlass.position.set(0, 2.3, 0);
  coreChamber.add(chamberGlass);

  const cherenkovWater = new THREE.Mesh(
    new THREE.CylinderGeometry(1.35, 1.35, 2.4, 20),
    M(0x00c8ff, { transparent: true, opacity: 0.28, emissive: 0x00aaff, emissiveIntensity: 0.9, depthWrite: false })
  );
  cherenkovWater.position.set(0, 2.2, 0);
  cherenkovWater.userData.cherenkovWater = true;
  coreChamber.add(cherenkovWater);

  const coreRods = [];
  const rodOffsets = [[0, 0], [0.55, 0], [-0.55, 0], [0, 0.55], [0, -0.55], [0.38, 0.38], [-0.38, -0.38]];
  for (const [rx, rz] of rodOffsets) {
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 2.2, 10), cherenkovBlue.clone());
    rod.position.set(rx, 2.2, rz);
    rod.userData.cherenkovRod = true;
    coreChamber.add(rod);
    coreRods.push(rod);
  }

  const chamberCap = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 1.65, 0.7, 24), steelDark);
  chamberCap.position.set(0, 4.05, 0);
  chamberCap.castShadow = true;
  coreChamber.add(chamberCap);

  S(labX - 1.85, labX + 1.85, FLOOR_TOP, FLOOR_TOP + 4.4, labZ - 1.85, labZ + 1.85, 'cherenkov_chamber', false);

  B(inn, 1.4, 0.90, 9.6, -14.9, FLOOR_TOP + 0.45, -37.0, steelDark, { cast: true, recv: true });
  B(inn, 1.5, 0.08, 9.8, -14.9, FLOOR_TOP + 0.94, -37.0, M(0x1e293b, { roughness: 0.3 }));
  S(-15.7, -14.1, FLOOR_TOP, FLOOR_TOP + 1.0, -41.9, -32.1, 'lab_workbench', false);

  const BENCH_TOP = FLOOR_TOP + 0.98;
  B(inn, 0.9, 0.85, 1.8, -14.9, BENCH_TOP + 0.425, -39.5, glass, { order: 3 });
  B(inn, 0.8, 0.65, 0.9, -14.9, BENCH_TOP + 0.325, -36.8, pipeSilver, { cast: true });
  const labScreen = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.65, 1.1), screenBlueMat.clone());
  labScreen.position.set(-14.7, BENCH_TOP + 0.42, -34.2);
  inn.add(labScreen);
  consoleScreens.push(labScreen);

  for (let mx = -14.2; mx <= -8.6; mx += 1.4) {
    B(inn, 1.15, 2.8, 0.95, mx, FLOOR_TOP + 1.4, -44.1, consoleMat, { cast: true, recv: true });
    const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.2, 0.04), cherenkovBlue);
    ledStrip.position.set(mx + 0.35, FLOOR_TOP + 1.4, -43.59);
    inn.add(ledStrip);
  }
  S(-14.9, -7.9, FLOOR_TOP, FLOOR_TOP + 2.8, -44.6, -43.6, 'mainframe_racks', false);

  for (const [ex, ez] of [[-11.0, -37.0], [1.0, -40.5], [1.0, -33.5], [12.0, -37.0]]) {
    const emLight = new THREE.Mesh(
      new THREE.BoxGeometry(4.5, 0.16, 0.18),
      M(0xdc2626, { emissive: 0xdc2626, emissiveIntensity: 1.8 })
    );
    emLight.position.set(ex, crH - 0.35, ez);
    emLight.userData.emergencyLight = true;
    emLight.visible = false;
    inn.add(emLight);
  }

  // =========================================================================
  // 11. YARD FLOODLIGHT POLES & RADIATION SIGNAGE
  // =========================================================================
  const floodPositions = [
    [-42, 42], [0, 42], [42, 42],
    [-42, -24], [42, -24],
    [-16, 22], [16, 22], [0, -26]
  ];
  for (const [fx, fz] of floodPositions) {
    const fl = new THREE.Group();
    fl.position.set(fx, PAD_H, fz);
    fl.userData.floodlight = true;
    fl.userData.initialOn = true;
    inn.add(fl);

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 1.2, 8), concreteDark);
    base.position.set(0, 0.6, 0);
    fl.add(base);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 15, 8), steelDark);
    pole.position.set(0, 7.5, 0);
    pole.castShadow = true;
    fl.add(pole);

    const head = new THREE.Mesh(new THREE.ConeGeometry(1.15, 2.2, 8), floodlightOn.clone());
    head.position.set(0, 15.2, 0);
    head.rotation.x = -Math.PI / 3;
    head.userData.floodHead = true;
    fl.add(head);

    floodlights.push(fl);
  }

  for (let i = 0; i < 8; i++) {
    const angle = i * Math.PI / 4;
    const sx = Math.cos(angle) * (IN_X - 2);
    const sz = Math.sin(angle) * (IN_Z - 2);
    const sign = new THREE.Group();
    sign.position.set(sx, PAD_H + 2.2, sz);
    sign.rotation.y = -angle;
    sign.add(new THREE.Mesh(
      new THREE.BoxGeometry(2.0, 1.4, 0.1),
      M(0xfbbf24, { emissive: 0xfbbf24, emissiveIntensity: 0.3 })
    ));
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.35, 0.04), M(0x0f172a, { roughness: 0.9 }));
    stripe.position.set(0, 0, 0.07);
    sign.add(stripe);
    inn.add(sign);
  }

  batcher.flush();

  // =========================================================================
  // 12. ZONES · MAP · CULL · RESERVATION · SELF-DRIVEN DOOR/SYSTEM HOOK
  // =========================================================================
  (aura.culls || (aura.culls = [])).push({ g: inn, x: X, z: Z, r: row.cullR ?? 190 });
  zone('NUCLEAR FACILITY — PERIMETER', X - IN_X, X + IN_X, Z - IN_Z, Z + IN_Z);
  zone('NUCLEAR FACILITY — WEST WALL BREACH', X - 63, X - 57, Z + BREACH_Z0, Z + BREACH_Z1);
  zone('NUCLEAR FACILITY — REACTOR CONTAINMENT', X - 16, X + 16, Z - 30, Z + 2);
  zone('NUCLEAR FACILITY — COOLING TOWERS', X - 42, X + 42, Z - 6, Z + 22);
  zone('NUCLEAR FACILITY — RESEARCH & CONTROL', X - 16, X + 16, Z - 45, Z - 29);
  mapRect(X, Z, W, D, '#dc2626', '#fbbf24', true);
  reserveFootprint(X - HW - 2, X + HW + 2, Z - HD - 2, Z + HD + 2, 'landmark');

  const _doorWorld = new THREE.Vector3();
  const DOOR_RADIUS = 6.0;
  const DOOR_SPEED = 2.6;

  function getPlayerWorldCoords() {
    const p = player || aura.player || {};
    const px = p.x ?? p.pos?.x ?? p.position?.x ?? aura.camera?.position?.x;
    const py = p.y ?? p.pos?.y ?? p.position?.y ?? aura.camera?.position?.y;
    const pz = p.z ?? p.pos?.z ?? p.position?.z ?? aura.camera?.position?.z;
    return [px, py, pz];
  }

  function removeDoorColliders(door) {
    if (door.collidersRemoved) return;
    door.collidersRemoved = true;
    for (const sb of [door.leftSolid, door.rightSolid]) {
      if (!sb) continue;
      sb.x0 = 0; sb.x1 = 0;
      sb.y0 = -9999; sb.y1 = -9998;
      sb.z0 = 0; sb.z1 = 0;
      sb.disabled = true;
      for (const list of [boxes, aura.boxes, aura.solids, aura.solidBoxes, aura.colliders]) {
        if (Array.isArray(list)) {
          const idx = list.indexOf(sb);
          if (idx >= 0) list.splice(idx, 1);
        }
      }
    }
  }

  function restoreDoorColliders(door) {
    if (!door.collidersRemoved) return;
    door.collidersRemoved = false;
    if (door.leftSolid && door.closedBounds?.left) {
      Object.assign(door.leftSolid, door.closedBounds.left, { disabled: false });
      if (!boxes.includes(door.leftSolid)) boxes.push(door.leftSolid);
      if (Array.isArray(aura.solids) && !aura.solids.includes(door.leftSolid)) aura.solids.push(door.leftSolid);
      if (Array.isArray(aura.boxes) && !aura.boxes.includes(door.leftSolid)) aura.boxes.push(door.leftSolid);
    }
    if (door.rightSolid && door.closedBounds?.right) {
      Object.assign(door.rightSolid, door.closedBounds.right, { disabled: false });
      if (!boxes.includes(door.rightSolid)) boxes.push(door.rightSolid);
      if (Array.isArray(aura.solids) && !aura.solids.includes(door.rightSolid)) aura.solids.push(door.rightSolid);
      if (Array.isArray(aura.boxes) && !aura.boxes.includes(door.rightSolid)) aura.boxes.push(door.rightSolid);
    }
  }

  function stepSlidingDoors(dt, elapsed, forceOpenAll = false) {
    const [px, py, pz] = getPlayerWorldCoords();
    const hasPlayerPos = typeof px === 'number' && typeof pz === 'number' && !Number.isNaN(px) && !Number.isNaN(pz);

    for (const door of slidingDoors) {
      if (door.manualOpenTimer > 0) {
        door.manualOpenTimer = Math.max(0, door.manualOpenTimer - dt);
      }

      door.group.getWorldPosition(_doorWorld);
      door.worldPos[0] = _doorWorld.x;
      door.worldPos[1] = _doorWorld.y;
      door.worldPos[2] = _doorWorld.z;

      let playerNear = false;
      if (hasPlayerPos) {
        const dx = px - _doorWorld.x;
        const dz = pz - _doorWorld.z;
        const dyOk = typeof py === 'number' && !Number.isNaN(py) ? Math.abs(py - _doorWorld.y) < 5.5 : true;
        playerNear = (dx * dx + dz * dz) <= DOOR_RADIUS * DOOR_RADIUS && dyOk;
      }

      const desiredOpen = forceOpenAll
        ? 1
        : (!door.locked && (playerNear || door.manualOpenTimer > 0)) ? 1 : 0;

      if (door.openProgress < desiredOpen) {
        door.openProgress = Math.min(desiredOpen, door.openProgress + dt * DOOR_SPEED);
      } else if (door.openProgress > desiredOpen) {
        door.openProgress = Math.max(desiredOpen, door.openProgress - dt * DOOR_SPEED);
      }

      const t = door.openProgress;
      const eased = t * t * (3 - 2 * t);
      const leafCenterOffset = door.closedOffset + eased * door.slideDistance;

      door.leftLeaf.position.z = -leafCenterOffset;
      door.rightLeaf.position.z = leafCenterOffset;

      if (door.openProgress > 0.35) {
        removeDoorColliders(door);
      } else {
        restoreDoorColliders(door);
      }

      const isMoving = Math.abs(door.openProgress - desiredOpen) > 0.01;
      for (const led of door.statusMeshes) {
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

  let lastFallbackMs = 0;
  inn.onBeforeRender = () => {
    const now = performance.now();
    // If worldSystems/nuclear.js is not ticking this frame, drive sliding doors automatically
    if (now - (facilityData._lastSystemTickMs || 0) > 40) {
      const dt = lastFallbackMs ? Math.min(0.05, (now - lastFallbackMs) / 1000) : 0.016;
      lastFallbackMs = now;
      stepSlidingDoors(dt, now / 1000, false);
    }
  };

  const facilityData = {
    object: g,
    boxes,
    interior: inn,
    gate: gateGroup,
    fencePanels,
    slidingDoors,
    stepSlidingDoors,
    _lastSystemTickMs: 0,
    coolingTowers,
    reactorDome: reactorGroup,
    reactorMesh: dome,
    beacons,
    floodlights,
    controlRoom: {
      lightPanel,
      floodSwitch,
      beaconSwitch,
      bigRedButton,
      buttonGlow,
      emergencyLights: inn.children.filter(c => c.userData.emergencyLight),
      consoleScreens
    },
    researchLab: {
      coreChamber,
      cherenkovWater,
      coreRods
    },
    steamVents: g.children.filter(c => c.userData.steamVent),
    anchors: {
      gate: [X, Y, Z + HD],
      wallBreach: [X - HW, Y + PAD_H, Z + (BREACH_Z0 + BREACH_Z1) / 2],
      airlock: [X + 12, Y + FLOOR_TOP, Z - 37],
      controlRoom: [X + 1, Y + FLOOR_TOP, Z - 37],
      researchLab: [X - 11, Y + FLOOR_TOP, Z - 37],
      reactorDome: [X + rxX, Y + 20, Z + rxZ],
      coolingTower1: [X - 28, Y + 28, Z + 8],
      coolingTower2: [X + 28, Y + 28, Z + 8]
    }
  };

  aura._nuclearFacility = facilityData;
  hooks._nuclearFacility = facilityData;

  return facilityData;
}

export const NUCLEAR_BUILDERS = {
  nuclear_facility: buildNuclearFacility,
  nuclear: buildNuclearFacility
};

export default NUCLEAR_BUILDERS;
