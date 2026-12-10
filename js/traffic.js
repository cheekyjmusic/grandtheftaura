import * as THREE from 'three';
import { collidesHorizontally, computeSupportFloor, gameState, hooks, player, pushFeed } from './state.js';
import { camera, scene } from './engine.js';
import { freeGeo } from './items.js';
import { getPlacement, querySolidBoxes } from './worldkit.js';
import { buildNpcMeshRaw } from './npcs.js';
import { buildSportsCar, buildVehicle, vehicles, VEHICLE_LOD_FAR2 } from './vehicles.js';
import { coupleTrailerToTruck } from './vehicleModels.js';

const trafficCars = [];
const ejectedDrivers = [];

const yieldFrame = () => new Promise((r) => requestAnimationFrame(r));

// Distance-based level-of-detail so a large, map-wide traffic stream stays cheap.
// Distant cars advance along their route but skip transform/wheel work most frames.
const TRAFFIC_LOD_DIST = 140;
const TRAFFIC_LOD_DIST_SQ = TRAFFIC_LOD_DIST * TRAFFIC_LOD_DIST;
const TRAFFIC_LOD_INTERVAL = 0.25;

// Forward look-ahead so traffic stops for houses/walls and keeps spacing instead
// of phasing through geometry. A couple of cheap probes per nearby car keeps this
// light even with a large map-wide stream (distant cars are skipped by the LOD).
const TRAFFIC_PROBE_DIST = 7.0;
const TRAFFIC_PROBE_HEIGHT = 1.5;
const TRAFFIC_PROBE_RADIUS = 0.9;
const TRAFFIC_FOLLOW_GAP = 6.5;
const TRAFFIC_LATERAL_CLEAR = 1.7;

// Corner discipline + obstacle awareness (Bug B). Cheap, staggered per car.
const TRAFFIC_ROAD_HALF_WIDTH = 9.0;   // clamp lateral drift to the carriageway
const TRAFFIC_CURVE_LOOKAHEAD = 12.0;  // metres to sample ahead for bends
const TRAFFIC_OBSTACLE_PROBE = 5.5;    // how far ahead solids are probed
const TRAFFIC_OBSTACLE_INTERVAL = 0.10; // seconds between a car's solid probes
const TRAFFIC_STUCK_SPEED = 0.5;
const TRAFFIC_STUCK_TIME = 2.5;
const TRAFFIC_REVERSE_TIME = 0.9;

// Cheap shared glass so traffic windows stay transparent on EVERY graphics tier.
let _trafficGlass = null;
function trafficGlassMaterial() {
  if (!_trafficGlass) {
    _trafficGlass = new THREE.MeshStandardMaterial({
      color: 0xa5d8ff, emissive: 0x0ea5e9, emissiveIntensity: 0.12,
      metalness: 0.85, roughness: 0.08, transparent: true, opacity: 0.34,
      depthWrite: false, side: THREE.DoubleSide
    });
  }
  return _trafficGlass;
}

function createRoute(points) {
  const lengths = points.map((point, index) => {
    const next = points[(index + 1) % points.length];
    return Math.hypot(next[0] - point[0], next[1] - point[1]);
  });
  const totalLength = lengths.reduce((sum, length) => sum + length, 0);
  return { points, lengths, totalLength };
}

const cityRoute = createRoute([[-120, -168], [120, -168], [120, 72], [-120, 72]]);
const southRoute = createRoute([[-120, -528], [120, -528], [120, -192], [-120, -192]]);

function routePoint(route, distance) {
  const { points, lengths, totalLength } = route;
  let remaining = ((distance % totalLength) + totalLength) % totalLength;
  for (let index = 0; index < points.length; index++) {
    const start = points[index], end = points[(index + 1) % points.length];
    const length = lengths[index];
    if (remaining <= length) {
      const t = remaining / length;
      return {
        x: start[0] + (end[0] - start[0]) * t,
        z: start[1] + (end[1] - start[1]) * t,
        yaw: Math.atan2(end[0] - start[0], end[1] - start[1])
      };
    }
    remaining -= length;
  }
  return { x: points[0][0], z: points[0][1], yaw: Math.PI / 2 };
}

function trafficBlockedAhead(vehicle, bucket) {
  const fx = Math.sin(vehicle.yaw);
  const fz = Math.cos(vehicle.yaw);
  const baseY = (Number.isFinite(vehicle.y) ? vehicle.y : 0.2) + 0.4;

  // Static world probe (houses, walls, etc.) just ahead of the bumper.
  // Use vehicle stepUp (0.6) so traffic can climb ramps/bridges
  for (let d = 2.2; d <= TRAFFIC_PROBE_DIST; d += 2.2) {
    const px = vehicle.x + fx * d;
    const pz = vehicle.z + fz * d;
    if (collidesHorizontally(px, pz, baseY, TRAFFIC_PROBE_HEIGHT, TRAFFIC_PROBE_RADIUS, 0.6)) {
      return true;
    }
  }

  // Keep a safe gap from the car directly ahead on the same route (cheap, world-space).
  if (bucket) {
    for (const other of bucket) {
      if (other === vehicle || !other.isTraffic) continue;
      const dx = other.x - vehicle.x;
      const dz = other.z - vehicle.z;
      const ahead = dx * fx + dz * fz;
      if (ahead <= 0.5 || ahead > TRAFFIC_FOLLOW_GAP) continue;
      const lateral = Math.abs(dx * fz - dz * fx);
      if (lateral < TRAFFIC_LATERAL_CLEAR) return true;
    }
  }
  return false;
}

function makeAutoGlassMaterial() {
  // Shared, always-transparent glass so low/medium/high tiers never swap in an
  // opaque painted window that would hide the driver.
  return trafficGlassMaterial();
}

function applyRealVehicleGlass(vehicle) {
  vehicle.windowMaterial = trafficGlassMaterial();
}

function decorateTaxi(vehicle) {
  applyRealVehicleGlass(vehicle);

  const trimMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.35 });
  const mirrorGlass = new THREE.MeshStandardMaterial({ color: 0xbae6fd, metalness: 0.95, roughness: 0.05 });

  const signBase = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.22, 0.32), trimMat);
  signBase.position.set(0, 1.46, -0.05);
  const signGlow = new THREE.Mesh(
    new THREE.BoxGeometry(0.68, 0.15, 0.34),
    new THREE.MeshBasicMaterial({ color: 0xfef08a })
  );
  signBase.add(signGlow);
  vehicle.root.add(signBase);

  for (const sx of [-1, 1]) {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.13, 0.16), trimMat);
    housing.position.set(sx * 1.04, 0.96, 0.56);
    const lens = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.10, 0.02), mirrorGlass);
    lens.position.set(0, 0, -0.08);
    housing.add(lens);
    vehicle.root.add(housing);
  }
}

function decorateShuttleBus(vehicle) {
  applyRealVehicleGlass(vehicle);

  const shellMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.32, metalness: 0.2 });
  const pillarMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.5 });
  const stripeMat = new THREE.MeshStandardMaterial({
    color: 0x0284c7,
    emissive: 0x0369a1,
    emissiveIntensity: 0.35,
    roughness: 0.35
  });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.85 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.9, roughness: 0.2 });
  const ceilingGlowMat = new THREE.MeshBasicMaterial({ color: 0xfff7d6 });
  const glassMat = makeAutoGlassMaterial();

  const busGroup = new THREE.Group();
  busGroup.name = 'lax_shuttle_coach';
  vehicle.root.add(busGroup);

  const addPart = (w, h, d, x, y, z, mat, opts = {}) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    if (opts.rx) mesh.rotation.x = opts.rx;
    if (opts.cast) mesh.castShadow = true;
    if (opts.order) mesh.renderOrder = opts.order;
    busGroup.add(mesh);
    return mesh;
  };

  const W = 2.24;
  const Z_FRONT = 2.40;
  const Z_REAR = -2.90;
  const L = Z_FRONT - Z_REAR;  
  const Z_MID = (Z_FRONT + Z_REAR) / 2;  
  const SILL_Y = 1.36;
  const HEAD_Y = 2.18;
  const WIN_H = HEAD_Y - SILL_Y;    
  const WIN_CY = (SILL_Y + HEAD_Y) / 2;  

  for (const sx of [-1, 1]) {
    addPart(0.12, 0.48, L, sx * (W / 2 - 0.06), 1.12, Z_MID, shellMat, { cast: true });
    addPart(0.14, 0.20, L + 0.04, sx * (W / 2 - 0.05), 1.24, Z_MID, stripeMat);
  }
  addPart(W, 0.48, 0.14, 0, 1.12, Z_FRONT - 0.07, shellMat, { cast: true });
  addPart(W + 0.04, 0.20, 0.16, 0, 1.24, Z_FRONT - 0.06, stripeMat);
  addPart(W, 0.48, 0.14, 0, 1.12, Z_REAR + 0.07, shellMat, { cast: true });
  addPart(W + 0.04, 0.20, 0.16, 0, 1.24, Z_REAR + 0.06, stripeMat);

  const pillarZs = [Z_FRONT - 0.07, 1.25, 0.15, -0.95, -2.05, Z_REAR + 0.07];
  for (const sx of [-1, 1]) {
    for (const pz of pillarZs) {
      addPart(0.11, WIN_H, 0.13, sx * (W / 2 - 0.06), WIN_CY, pz, pillarMat, { cast: true });
    }
  }
  addPart(0.08, WIN_H, 0.10, 0, WIN_CY, Z_FRONT - 0.06, pillarMat);

  addPart(W - 0.22, WIN_H - 0.04, 0.04, 0, WIN_CY, Z_FRONT - 0.06, glassMat, { order: 3 });
  addPart(W - 0.22, WIN_H - 0.04, 0.04, 0, WIN_CY, Z_REAR + 0.06, glassMat, { order: 3 });
  for (const sx of [-1, 1]) {
    addPart(0.04, WIN_H - 0.04, L - 0.24, sx * (W / 2 - 0.06), WIN_CY, Z_MID, glassMat, { order: 3 });
  }

  addPart(W + 0.06, 0.16, L + 0.08, 0, HEAD_Y + 0.08, Z_MID, shellMat, { cast: true });
  addPart(W + 0.10, 0.06, L + 0.12, 0, HEAD_Y + 0.03, Z_MID, stripeMat);
  addPart(1.56, 0.22, 0.10, 0, HEAD_Y + 0.11, Z_FRONT + 0.02, pillarMat);
  addPart(1.44, 0.14, 0.12, 0, HEAD_Y + 0.11, Z_FRONT + 0.03, new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
  addPart(1.15, 0.14, 1.10, 0, HEAD_Y + 0.22, 0.45, shellMat, { cast: true });
  addPart(1.15, 0.14, 1.10, 0, HEAD_Y + 0.22, -1.35, shellMat, { cast: true });

  addPart(0.32, 0.04, L - 0.6, 0, HEAD_Y - 0.02, Z_MID, ceilingGlowMat);
  for (const sz of [0.55, -0.35, -1.25, -2.15]) {
    for (const sx of [-1, 1]) {
      addPart(0.56, 0.12, 0.46, sx * 0.68, 1.24, sz, seatMat);
      addPart(0.54, 0.48, 0.10, sx * 0.68, 1.48, sz - 0.20, seatMat);
    }
  }
  addPart(0.62, 0.56, 0.72, 0.66, 1.38, 1.45, pillarMat);
  for (const gz of [0.95, -0.65, -2.15]) {
    addPart(0.05, 0.96, 0.05, -0.34, 1.70, gz, poleMat);
    addPart(0.05, 0.96, 0.05,  0.34, 1.70, gz, poleMat);
  }
}

// Seat the driver using the car's real seat/camera anchor so the head lands in
// the window band (Bug A). The rig is ~1.75 m tall at scale 1; we scale it so
// the head reaches just above the beltline and parent it to the near chassis so
// it rides with (and vanishes with) the full-detail LOD.
function seatTrafficDriver(vehicle, driverMesh, colorIndex) {
  applyRealVehicleGlass(vehicle);

  const camSeat = vehicle.cameraSeat;
  const seat = camSeat && typeof camSeat.clone === 'function' ? camSeat.clone() : new THREE.Vector3(-0.42, 1.02, 0.12);
  const isBus = Boolean(vehicle.isBus);
  const isTruck = Boolean(vehicle.isSemiTruck);
  const headTop = isBus ? 2.05 : isTruck ? 2.55 : 1.42;   // target head-top height (local)
  const driverScale = isBus ? 0.72 : isTruck ? 0.78 : 0.52;

  // Anchor the feet so the scaled head-top lands at headTop.
  const HEAD_H = 1.62;
  driverMesh.scale.setScalar(driverScale);
  driverMesh.position.set(seat.x, headTop - HEAD_H * driverScale, seat.z);
  driverMesh.userData.armL.rotation.x = -0.95;
  driverMesh.userData.armR.rotation.x = -0.95;

  // Recompute bounds so frustum culling never drops the seated driver.
  driverMesh.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(driverMesh);
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  driverMesh.geometry?.computeBoundingSphere?.();
  driverMesh.userData.boundingSphere = sphere;

  const parent = vehicle.chassis || vehicle.root;
  parent.add(driverMesh);
  driverMesh.visible = true;
  return driverMesh;
}

function attachTrafficDriver(vehicle, route, progress, speed, driverId, colorIndex) {
  applyRealVehicleGlass(vehicle);
  vehicle.isTraffic = true;
  vehicle.trafficRoute = route;
  vehicle.trafficProgress = progress;
  vehicle.trafficSpeed = speed;
  vehicle.speed = speed;
  vehicle._probePhase = (driverId % 10) / 10;
  vehicle._blocked = false;
  vehicle._blockTimer = 0;
  vehicle._stuckTimer = 0;
  vehicle._reverseTimer = 0;

  const skins = [0xf1c27d, 0xb77955, 0xd99b72, 0x8d5524, 0xe0ac69];
  const driverMesh = buildNpcMeshRaw(0x334155, 0x0f172a, null, {
    age: 'adult',
    id: driverId,
    skin: skins[colorIndex % skins.length]
  });
  seatTrafficDriver(vehicle, driverMesh, colorIndex);
  vehicle.driver = { name: `${vehicle.name} DRIVER`, mesh: driverMesh, ejected: false };
}

let initialized = false;

export function buildCityTraffic() {
  if (initialized) return trafficCars;
  initialized = true;

  const paint = [[0x2563eb, 0xe2e8f0], [0x16a34a, 0xf8fafc], [0x7c3aed, 0xfacc15], [0x334155, 0x38bdf8]];
  [24, 96, 168, 240, 312, 384, 456, 528, 600, 672, 744, 816].forEach((progress, index) => {
    const point = routePoint(cityRoute, progress);
    const vehicle = buildSportsCar({
      name: `SUNNYVALE TRAFFIC ${index + 1}`,
      bodyHex: paint[index % paint.length][0], accentHex: paint[index % paint.length][1],
      x: point.x, z: point.z, yaw: point.yaw, isCoupe: index % 2 === 0
    });
    attachTrafficDriver(vehicle, cityRoute, progress, 6.4 + (index % 3) * 0.6, 700 + index, index);
    vehicle.driver.name = `SUNNYVALE DRIVER ${index + 1}`;
    trafficCars.push(vehicle);
  });

  // Moving traffic on the southern Sunnyvale extension
  [48, 160, 272, 384, 496, 608].forEach((progress, index) => {
    const point = routePoint(southRoute, progress);
    const vehicle = buildSportsCar({
      name: `SUNNYVALE SOUTH TRAFFIC ${index + 1}`,
      bodyHex: paint[(index + 2) % paint.length][0],
      accentHex: paint[(index + 2) % paint.length][1],
      x: point.x, z: point.z, yaw: point.yaw, isCoupe: index % 2 === 1
    });
    attachTrafficDriver(vehicle, southRoute, progress, 6.1 + (index % 3) * 0.6, 720 + index, index + 2);
    vehicle.driver.name = `SOUTH DRIVER ${index + 1}`;
    trafficCars.push(vehicle);
  });

  // Parked cars outside the residential houses (static, not part of the flow)
  const parkedColors = [0x1e293b, 0x7f1d1d, 0x1e3a8a, 0x065f46, 0x78350f];
  const parkSpecial = new Set([
    '0,0', '0,-96', '-48,-48', '48,48', '0,-48', '48,-48', '0,48',
    '-48,-96', '48,-96', '-96,-96', '96,-96',
    '0,-144', '-48,-144', '48,-144', '-96,-144', '96,-144'
  ]);
  const parkBlocks = [];
  for (const bx of [-96, -48, 0, 48, 96]) {
    for (let bz = -192; bz >= -528; bz -= 48) {
      if (parkSpecial.has(`${bx},${bz}`)) continue;
      parkBlocks.push([bx, bz]);
    }
  }
  parkBlocks.forEach(([bx, bz], index) => {
    if (index % 2 !== 0) return;
    const vehicle = buildSportsCar({
      name: `PARKED RESIDENCE ${index + 1}`,
      bodyHex: parkedColors[index % parkedColors.length],
      accentHex: 0xe2e8f0,
      x: bx + 10, z: bz + 15, yaw: 0, isCoupe: index % 2 === 0
    });
    applyRealVehicleGlass(vehicle);
    vehicle.isTraffic = false;
    vehicle.speed = 0;
    vehicle.lodFullDistance = 24;
    trafficCars.push(vehicle);
  });

  const laxRec = getPlacement('lax/terminal');
  const tx = laxRec?.row?.at?.[0] ?? 248;
  const tz = laxRec?.row?.at?.[1] ?? 565;

  const laxDeparturesRoute = createRoute([
    [tx - 16, tz - 148],
    [tx - 16, tz + 148],
    [tx + 51, tz + 148],
    [tx + 51, tz - 148]
  ]);

  const laxArrivalsRoute = createRoute([
    [tx - 20, tz - 144],
    [tx - 20, tz + 144],
    [tx + 37, tz + 144],
    [tx + 37, tz - 144]
  ]);

  const airportFleet = [
    { type: 'bus',  name: 'LAX SHUTTLE BUS 1', route: laxDeparturesRoute, progress: 40,  speed: 6.2, driverId: 710 },
    { type: 'bus',  name: 'LAX SHUTTLE BUS 2', route: laxDeparturesRoute, progress: 410, speed: 6.0, driverId: 711 },
    { type: 'taxi', name: 'LAX CAB 101',       route: laxDeparturesRoute, progress: 220, speed: 7.4, driverId: 712 },
    { type: 'taxi', name: 'LAX CAB 204',       route: laxArrivalsRoute,   progress: 90,  speed: 7.2, driverId: 713 },
    { type: 'bus',  name: 'LAX TERMINAL LINK', route: laxArrivalsRoute,   progress: 390, speed: 5.9, driverId: 714 }
  ];

  airportFleet.forEach((spec, i) => {
    const isBus = spec.type === 'bus';
    const point = routePoint(spec.route, spec.progress);
    const vehicle = buildSportsCar({
      name: spec.name,
      bodyHex: isBus ? 0xf8fafc : 0xfacc15,
      accentHex: isBus ? 0x0284c7 : 0x111827,
      x: point.x,
      z: point.z,
      yaw: point.yaw,
      isCoupe: false
    });

    if (isBus) {
      decorateShuttleBus(vehicle);
    } else {
      decorateTaxi(vehicle);
    }

    vehicle.isTraffic = true;
    vehicle.trafficRoute = spec.route;
    vehicle.trafficProgress = spec.progress;
    vehicle.trafficSpeed = spec.speed;
    vehicle.speed = spec.speed;

    const driverMesh = buildNpcMeshRaw(isBus ? 0x0369a1 : 0x334155, 0x0f172a, null, {
      age: 'adult',
      id: spec.driverId,
      skin: [0xf1c27d, 0xb77955, 0xd99b72, 0x8d5524, 0xe0ac69][i % 5]
    });
    seatTrafficDriver(vehicle, driverMesh, i);

    vehicle.driver = { name: `${spec.name} DRIVER`, mesh: driverMesh, ejected: false };
    trafficCars.push(vehicle);
  });

  // --- Map-wide moving traffic streams ---
  const streamColors = [[0x0ea5e9, 0xf8fafc], [0xdc2626, 0x111827], [0x16a34a, 0xf8fafc], [0xf59e0b, 0x111827]];

  // Downtown Los Aura street grid stream
  const dtRoute = createRoute([[-108, 468], [124, 468], [124, 660], [-108, 660]]);
  [40, 150, 260, 370, 480].forEach((progress, index) => {
    const point = routePoint(dtRoute, progress);
    const vehicle = buildSportsCar({
      name: `DOWNTOWN TRAFFIC ${index + 1}`,
      bodyHex: streamColors[index % streamColors.length][0],
      accentHex: streamColors[index % streamColors.length][1],
      x: point.x, z: point.z, yaw: point.yaw, isCoupe: index % 2 === 0
    });
    attachTrafficDriver(vehicle, dtRoute, progress, 6.8 + (index % 3) * 0.5, 760 + index, index);
    trafficCars.push(vehicle);
  });

  // I-88 freeway stream (looping both carriageways)
  const fwyRoute = createRoute([[-40, -560], [-40, 700], [40, 700], [40, -560]]);
  [60, 220, 380, 540, 700, 860].forEach((progress, index) => {
    const point = routePoint(fwyRoute, progress);
    const vehicle = buildSportsCar({
      name: `I-88 TRAFFIC ${index + 1}`,
      bodyHex: streamColors[(index + 2) % streamColors.length][0],
      accentHex: streamColors[(index + 2) % streamColors.length][1],
      x: point.x, z: point.z, yaw: point.yaw, isCoupe: index % 2 === 1
    });
    attachTrafficDriver(vehicle, fwyRoute, progress, 9.5 + (index % 3), 780 + index, index + 2);
    trafficCars.push(vehicle);
  });

  // Properly implemented 18-wheeler hauling the freeway stream
  const semiPoint = routePoint(fwyRoute, 300);
  const semiTruck = buildVehicle({
    type: 'semi',
    name: 'I-88 FREIGHT 18-WHEELER',
    bodyHex: 0xb91c1c,
    accentHex: 0xf8fafc,
    x: semiPoint.x,
    z: semiPoint.z,
    yaw: semiPoint.yaw,
    hasSleeper: true
  });
  attachTrafficDriver(semiTruck, fwyRoute, 300, 8.6, 790, 0);
  trafficCars.push(semiTruck);

  // 18-wheelers actually driving the Sunnyvale streets so they're visible near spawn
  const svSemiPoint = routePoint(cityRoute, 200);
  const svSemi = buildVehicle({
    type: 'semi',
    name: 'SUNNYVALE FREIGHT 18-WHEELER',
    bodyHex: 0x1d4ed8,
    accentHex: 0xf8fafc,
    x: svSemiPoint.x,
    z: svSemiPoint.z,
    yaw: svSemiPoint.yaw,
    hasSleeper: true
  });
  attachTrafficDriver(svSemi, cityRoute, 200, 7.2, 792, 1);
  trafficCars.push(svSemi);

  const svSouthSemiPoint = routePoint(southRoute, 320);
  const svSouthSemi = buildVehicle({
    type: 'semi',
    name: 'SUNNYVALE SOUTH FREIGHT 18-WHEELER',
    bodyHex: 0x047857,
    accentHex: 0xf8fafc,
    x: svSouthSemiPoint.x,
    z: svSouthSemiPoint.z,
    yaw: svSouthSemiPoint.yaw,
    hasSleeper: false
  });
  attachTrafficDriver(svSouthSemi, southRoute, 320, 6.8, 793, 2);
  trafficCars.push(svSouthSemi);

  // Coupled tractor + cargo trailer parked at the LAX freight hangars
  const parkedSemi = buildVehicle({
    type: 'semi', name: 'LAX FREIGHT TRACTOR',
    bodyHex: 0x1e3a8a, accentHex: 0xf8fafc, x: 470, z: 664, yaw: Math.PI
  });
  const parkedTrailer = buildVehicle({
    type: 'trailer', name: 'LAX CARGO TRAILER',
    bodyHex: 0xf8fafc, accentHex: 0xb91c1c, x: 470, z: 664, yaw: Math.PI
  });
  coupleTrailerToTruck(parkedSemi, parkedTrailer, 0);
  parkedSemi.isTraffic = false;
  parkedTrailer.isTraffic = false;
  trafficCars.push(parkedSemi, parkedTrailer);

  return trafficCars;
}

export async function buildCityTrafficAsync({ onProgress = null } = {}) {
  if (initialized) return trafficCars;
  initialized = true;

  const paint = [[0x2563eb, 0xe2e8f0], [0x16a34a, 0xf8fafc], [0x7c3aed, 0xfacc15], [0x334155, 0x38bdf8]];

  // Batch 1: Sunnyvale main cityRoute traffic (12 cars + drivers).
  [24, 96, 168, 240, 312, 384, 456, 528, 600, 672, 744, 816].forEach((progress, index) => {
    const point = routePoint(cityRoute, progress);
    const vehicle = buildSportsCar({
      name: `SUNNYVALE TRAFFIC ${index + 1}`,
      bodyHex: paint[index % paint.length][0], accentHex: paint[index % paint.length][1],
      x: point.x, z: point.z, yaw: point.yaw, isCoupe: index % 2 === 0
    });
    attachTrafficDriver(vehicle, cityRoute, progress, 6.4 + (index % 3) * 0.6, 700 + index, index);
    vehicle.driver.name = `SUNNYVALE DRIVER ${index + 1}`;
    trafficCars.push(vehicle);
  });
  if (onProgress) await onProgress(1, 5);
  await yieldFrame();

  // Batch 2: Sunnyvale South southRoute traffic.
  [48, 160, 272, 384, 496, 608].forEach((progress, index) => {
    const point = routePoint(southRoute, progress);
    const vehicle = buildSportsCar({
      name: `SUNNYVALE SOUTH TRAFFIC ${index + 1}`,
      bodyHex: paint[(index + 2) % paint.length][0],
      accentHex: paint[(index + 2) % paint.length][1],
      x: point.x, z: point.z, yaw: point.yaw, isCoupe: index % 2 === 1
    });
    attachTrafficDriver(vehicle, southRoute, progress, 6.1 + (index % 3) * 0.6, 720 + index, index + 2);
    vehicle.driver.name = `SOUTH DRIVER ${index + 1}`;
    trafficCars.push(vehicle);
  });
  if (onProgress) await onProgress(2, 5);
  await yieldFrame();

  // Batch 3: Parked residential cars (static, not part of the flow).
  const parkedColors = [0x1e293b, 0x7f1d1d, 0x1e3a8a, 0x065f46, 0x78350f];
  const parkSpecial = new Set([
    '0,0', '0,-96', '-48,-48', '48,48', '0,-48', '48,-48', '0,48',
    '-48,-96', '48,-96', '-96,-96', '96,-96',
    '0,-144', '-48,-144', '48,-144', '-96,-144', '96,-144'
  ]);
  const parkBlocks = [];
  for (const bx of [-96, -48, 0, 48, 96]) {
    for (let bz = -192; bz >= -528; bz -= 48) {
      if (parkSpecial.has(`${bx},${bz}`)) continue;
      parkBlocks.push([bx, bz]);
    }
  }
  parkBlocks.forEach(([bx, bz], index) => {
    if (index % 2 !== 0) return;
    const vehicle = buildSportsCar({
      name: `PARKED RESIDENCE ${index + 1}`,
      bodyHex: parkedColors[index % parkedColors.length],
      accentHex: 0xe2e8f0,
      x: bx + 10, z: bz + 15, yaw: 0, isCoupe: index % 2 === 0
    });
    applyRealVehicleGlass(vehicle);
    vehicle.isTraffic = false;
    vehicle.speed = 0;
    vehicle.lodFullDistance = 24;
    trafficCars.push(vehicle);
  });
  if (onProgress) await onProgress(3, 5);
  await yieldFrame();

  // Batch 4: LAX airport fleet (buses, cabs, and drivers).
  const laxRec = getPlacement('lax/terminal');
  const tx = laxRec?.row?.at?.[0] ?? 248;
  const tz = laxRec?.row?.at?.[1] ?? 565;

  const laxDeparturesRoute = createRoute([
    [tx - 16, tz - 148],
    [tx - 16, tz + 148],
    [tx + 51, tz + 148],
    [tx + 51, tz - 148]
  ]);

  const laxArrivalsRoute = createRoute([
    [tx - 20, tz - 144],
    [tx - 20, tz + 144],
    [tx + 37, tz + 144],
    [tx + 37, tz - 144]
  ]);

  const airportFleet = [
    { type: 'bus',  name: 'LAX SHUTTLE BUS 1', route: laxDeparturesRoute, progress: 40,  speed: 6.2, driverId: 710 },
    { type: 'bus',  name: 'LAX SHUTTLE BUS 2', route: laxDeparturesRoute, progress: 410, speed: 6.0, driverId: 711 },
    { type: 'taxi', name: 'LAX CAB 101',       route: laxDeparturesRoute, progress: 220, speed: 7.4, driverId: 712 },
    { type: 'taxi', name: 'LAX CAB 204',       route: laxArrivalsRoute,   progress: 90,  speed: 7.2, driverId: 713 },
    { type: 'bus',  name: 'LAX TERMINAL LINK', route: laxArrivalsRoute,   progress: 390, speed: 5.9, driverId: 714 }
  ];

  airportFleet.forEach((spec, i) => {
    const isBus = spec.type === 'bus';
    const point = routePoint(spec.route, spec.progress);
    const vehicle = buildSportsCar({
      name: spec.name,
      bodyHex: isBus ? 0xf8fafc : 0xfacc15,
      accentHex: isBus ? 0x0284c7 : 0x111827,
      x: point.x,
      z: point.z,
      yaw: point.yaw,
      isCoupe: false
    });

    if (isBus) {
      decorateShuttleBus(vehicle);
    } else {
      decorateTaxi(vehicle);
    }

    vehicle.isTraffic = true;
    vehicle.trafficRoute = spec.route;
    vehicle.trafficProgress = spec.progress;
    vehicle.trafficSpeed = spec.speed;
    vehicle.speed = spec.speed;

    const driverMesh = buildNpcMeshRaw(isBus ? 0x0369a1 : 0x334155, 0x0f172a, null, {
      age: 'adult',
      id: spec.driverId,
      skin: [0xf1c27d, 0xb77955, 0xd99b72, 0x8d5524, 0xe0ac69][i % 5]
    });
    seatTrafficDriver(vehicle, driverMesh, i);

    vehicle.driver = { name: `${spec.name} DRIVER`, mesh: driverMesh, ejected: false };
    trafficCars.push(vehicle);
  });
  if (onProgress) await onProgress(4, 5);
  await yieldFrame();

  // Batch 5: Downtown, I-88 freeway, 18-wheeler semis, and coupled LAX tractor/trailer.
  const streamColors = [[0x0ea5e9, 0xf8fafc], [0xdc2626, 0x111827], [0x16a34a, 0xf8fafc], [0xf59e0b, 0x111827]];

  const dtRoute = createRoute([[-108, 468], [124, 468], [124, 660], [-108, 660]]);
  [40, 150, 260, 370, 480].forEach((progress, index) => {
    const point = routePoint(dtRoute, progress);
    const vehicle = buildSportsCar({
      name: `DOWNTOWN TRAFFIC ${index + 1}`,
      bodyHex: streamColors[index % streamColors.length][0],
      accentHex: streamColors[index % streamColors.length][1],
      x: point.x, z: point.z, yaw: point.yaw, isCoupe: index % 2 === 0
    });
    attachTrafficDriver(vehicle, dtRoute, progress, 6.8 + (index % 3) * 0.5, 760 + index, index);
    trafficCars.push(vehicle);
  });

  const fwyRoute = createRoute([[-40, -560], [-40, 700], [40, 700], [40, -560]]);
  [60, 220, 380, 540, 700, 860].forEach((progress, index) => {
    const point = routePoint(fwyRoute, progress);
    const vehicle = buildSportsCar({
      name: `I-88 TRAFFIC ${index + 1}`,
      bodyHex: streamColors[(index + 2) % streamColors.length][0],
      accentHex: streamColors[(index + 2) % streamColors.length][1],
      x: point.x, z: point.z, yaw: point.yaw, isCoupe: index % 2 === 1
    });
    attachTrafficDriver(vehicle, fwyRoute, progress, 9.5 + (index % 3), 780 + index, index + 2);
    trafficCars.push(vehicle);
  });

  const semiPoint = routePoint(fwyRoute, 300);
  const semiTruck = buildVehicle({
    type: 'semi',
    name: 'I-88 FREIGHT 18-WHEELER',
    bodyHex: 0xb91c1c,
    accentHex: 0xf8fafc,
    x: semiPoint.x,
    z: semiPoint.z,
    yaw: semiPoint.yaw,
    hasSleeper: true
  });
  attachTrafficDriver(semiTruck, fwyRoute, 300, 8.6, 790, 0);
  trafficCars.push(semiTruck);

  const svSemiPoint = routePoint(cityRoute, 200);
  const svSemi = buildVehicle({
    type: 'semi',
    name: 'SUNNYVALE FREIGHT 18-WHEELER',
    bodyHex: 0x1d4ed8,
    accentHex: 0xf8fafc,
    x: svSemiPoint.x,
    z: svSemiPoint.z,
    yaw: svSemiPoint.yaw,
    hasSleeper: true
  });
  attachTrafficDriver(svSemi, cityRoute, 200, 7.2, 792, 1);
  trafficCars.push(svSemi);

  const svSouthSemiPoint = routePoint(southRoute, 320);
  const svSouthSemi = buildVehicle({
    type: 'semi',
    name: 'SUNNYVALE SOUTH FREIGHT 18-WHEELER',
    bodyHex: 0x047857,
    accentHex: 0xf8fafc,
    x: svSouthSemiPoint.x,
    z: svSouthSemiPoint.z,
    yaw: svSouthSemiPoint.yaw,
    hasSleeper: false
  });
  attachTrafficDriver(svSouthSemi, southRoute, 320, 6.8, 793, 2);
  trafficCars.push(svSouthSemi);

  const parkedSemi = buildVehicle({
    type: 'semi', name: 'LAX FREIGHT TRACTOR',
    bodyHex: 0x1e3a8a, accentHex: 0xf8fafc, x: 470, z: 664, yaw: Math.PI
  });
  const parkedTrailer = buildVehicle({
    type: 'trailer', name: 'LAX CARGO TRAILER',
    bodyHex: 0xf8fafc, accentHex: 0xb91c1c, x: 470, z: 664, yaw: Math.PI
  });
  coupleTrailerToTruck(parkedSemi, parkedTrailer, 0);
  parkedSemi.isTraffic = false;
  parkedTrailer.isTraffic = false;
  trafficCars.push(parkedSemi, parkedTrailer);

  if (onProgress) await onProgress(5, 5);
  await yieldFrame();

  return trafficCars;
}

function ejectTrafficDriver(vehicle) {
  const driver = vehicle.driver;
  if (!driver || !vehicle.isTraffic) return;

  vehicle.root.updateMatrixWorld(true);
  const exitPosition = vehicle.root.localToWorld(new THREE.Vector3(-1.55, 0.16, 0.4));
  scene.attach(driver.mesh);
  driver.mesh.scale.setScalar(1);
  driver.mesh.position.copy(exitPosition);
  driver.mesh.rotation.set(0, vehicle.yaw - Math.PI / 2, 0);
  driver.x = exitPosition.x;
  driver.y = exitPosition.y;
  driver.z = exitPosition.z;
  driver.yaw = vehicle.yaw - Math.PI / 2;
  driver.ejectTimer = 0.72;
  driver.vx = Math.sin(driver.yaw) * 4.2 + Math.sin(vehicle.yaw) * 1.5;
  driver.vy = 3.4;
  driver.vz = Math.cos(driver.yaw) * 4.2 + Math.cos(vehicle.yaw) * 1.5;
  driver.timer = 8;
  driver.ejected = true;
  ejectedDrivers.push(driver);
  vehicle.driver = null;
  vehicle.isTraffic = false;
  vehicle.speed = 0;
  vehicle.velX = 0;
  vehicle.velZ = 0;
  pushFeed('YOU PULLED THE DRIVER OUT — TAKE THE VEHICLE!', 'border-l-rose-400');
}

hooks.onVehicleEnter = ejectTrafficDriver;

// --- Bug B helpers ---------------------------------------------------------

// Signed heading change (radians) across a short look-ahead. Large magnitude ==
// a bend, so the car must slow and hug the lane centre.
function routeCurvature(route, progress) {
  const a = routePoint(route, progress);
  const b = routePoint(route, progress + TRAFFIC_CURVE_LOOKAHEAD);
  let d = b.yaw - a.yaw;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Clamp a kinematic car to the carriageway and scale its speed for the bend.
function applyCornerDiscipline(vehicle, route) {
  const curve = routeCurvature(route, vehicle.trafficProgress);
  const cornerScale = Math.max(0.35, 1 - Math.abs(curve) * 0.9);
  vehicle._cornerScale = cornerScale;

  // Re-derive the point and pull it back toward the lane centre by the drift we
  // accumulated from corner-cutting on the previous frames.
  const p = routePoint(route, vehicle.trafficProgress);
  if (vehicle._laneDrift) {
    const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);
    const clamped = Math.max(-TRAFFIC_ROAD_HALF_WIDTH, Math.min(TRAFFIC_ROAD_HALF_WIDTH, vehicle._laneDrift));
    p.x += rx * clamped;
    p.z += rz * clamped;
    vehicle._laneDrift *= 0.85;   // bleed off, don't fight the clamp forever
  }
  return p;
}

// Staggered solid probe against the spatial hash + nearby vehicles. Returns true
// when the path just ahead is obstructed.
function trafficObstacleAhead(vehicle, bucket) {
  const fx = Math.sin(vehicle.yaw), fz = Math.cos(vehicle.yaw);
  const baseY = (Number.isFinite(vehicle.y) ? vehicle.y : 0.2) + 0.4;
  const r = TRAFFIC_PROBE_RADIUS;

  for (let d = 2.4; d <= TRAFFIC_OBSTACLE_PROBE; d += 1.6) {
    const px = vehicle.x + fx * d, pz = vehicle.z + fz * d;
    const boxes = querySolidBoxes(px - r, px + r, pz - r, pz + r);
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      // For ramp boxes, use precise surface height
      let surfaceY = b.maxY;
      if (b.ramp && b.heightAt) surfaceY = b.heightAt(px, pz);
      // Block only if surface is above step-up threshold (0.6 for vehicles)
      if (surfaceY <= baseY + 0.6) continue;
      if (b.minX < px + r && b.maxX > px - r && b.minZ < pz + r && b.maxZ > pz - r &&
          b.minY < baseY + TRAFFIC_PROBE_HEIGHT && b.maxY > baseY) {
        return true;
      }
    }
  }

  // Parked cars and the rest of the flow (world-space, cheap).
  for (const other of trafficCars) {
    if (other === vehicle || other.isTraffic) continue;
    const dx = other.x - vehicle.x, dz = other.z - vehicle.z;
    const ahead = dx * fx + dz * fz;
    if (ahead <= 0.5 || ahead > TRAFFIC_OBSTACLE_PROBE) continue;
    if (Math.abs(dx * fz - dz * fx) < TRAFFIC_LATERAL_CLEAR + 1.0) return true;
  }
  if (bucket) {
    for (const other of bucket) {
      if (other === vehicle || !other.isTraffic) continue;
      const dx = other.x - vehicle.x, dz = other.z - vehicle.z;
      const ahead = dx * fx + dz * fz;
      if (ahead <= 0.5 || ahead > TRAFFIC_FOLLOW_GAP) continue;
      if (Math.abs(dx * fz - dz * fx) < TRAFFIC_LATERAL_CLEAR) return true;
    }
  }
  return false;
}

// Never integrate a position into a solid: try full step, then slide on each axis.
function resolveTrafficSlide(vehicle, nx, nz) {
  const baseY = (Number.isFinite(vehicle.y) ? vehicle.y : 0.2) + 0.4;
  const r = TRAFFIC_PROBE_RADIUS;
  const blockedAt = (px, pz) => {
    const boxes = querySolidBoxes(px - r, px + r, pz - r, pz + r);
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      // For ramp boxes, use precise surface height
      let surfaceY = b.maxY;
      if (b.ramp && b.heightAt) surfaceY = b.heightAt(px, pz);
      // Block only if surface is above step-up threshold (0.6 for vehicles)
      if (surfaceY <= baseY + 0.6) continue;
      if (b.minX < px + r && b.maxX > px - r && b.minZ < pz + r && b.maxZ > pz - r &&
          b.minY < baseY + TRAFFIC_PROBE_HEIGHT && b.maxY > baseY) return true;
    }
    return false;
  };
  if (!blockedAt(nx, nz)) { vehicle.x = nx; vehicle.z = nz; return; }
  if (!blockedAt(nx, vehicle.z)) { vehicle.x = nx; return; }
  if (!blockedAt(vehicle.x, nz)) { vehicle.z = nz; return; }
  // Fully boxed in: hold position, let stuck recovery take over.
}

export function updateCityTraffic(dt) {
  const guest = hooks.mpIsGuest();

  // Bucket traffic by route once per frame so the leader look-ahead stays O(n).
  let routeBuckets = null;
  if (!guest) {
    routeBuckets = new Map();
    for (const vehicle of trafficCars) {
      if (!vehicle.isTraffic) continue;
      const route = vehicle.trafficRoute || cityRoute;
      let arr = routeBuckets.get(route);
      if (!arr) routeBuckets.set(route, arr = []);
      arr.push(vehicle);
    }
  }

  for (const vehicle of trafficCars) {
    if (guest) {
      const gdx = vehicle.x - player.x, gdz = vehicle.z - player.z;
      if (gdx * gdx + gdz * gdz <= TRAFFIC_LOD_DIST_SQ) {
        vehicle.wheelSpinners.forEach((wheel) => { wheel.rotation.x += ((vehicle.speed || 0) * dt) / 0.38; });
      }
      continue;
    }
    if (!vehicle.isTraffic || (gameState.inCar && vehicles[gameState.activeCarIndex] === vehicle)) continue;
    const idx = vehicles.indexOf(vehicle);
    const owner = hooks.mpCarOwner(idx);
    if (owner && owner !== hooks.mpLocalId()) continue;

    const route = vehicle.trafficRoute || cityRoute;

    // Cheap LOD: distant cars keep streaming but skip heavy per-frame work.
    const ldx = vehicle.x - player.x, ldz = vehicle.z - player.z;
    vehicle._lodAcc = (vehicle._lodAcc || 0) + dt;
    if (ldx * ldx + ldz * ldz > TRAFFIC_LOD_DIST_SQ && vehicle._lodAcc < TRAFFIC_LOD_INTERVAL) {
      vehicle.trafficProgress = (vehicle.trafficProgress + vehicle.trafficSpeed * dt) % route.totalLength;
      continue;
    }
    vehicle._lodAcc = 0;

    const bucket = routeBuckets ? routeBuckets.get(route) : null;

    // Stagger solid probes across frames so we don't query the hash for every car
    // on the same tick.
    vehicle._probePhase = (vehicle._probePhase + dt) % 1;
    vehicle._probeTimer = (vehicle._probeTimer || 0) - dt;
    if (vehicle._probeTimer <= 0) {
      vehicle._probeTimer = TRAFFIC_OBSTACLE_INTERVAL;
      vehicle._blocked = trafficObstacleAhead(vehicle, bucket);
    }
    const blocked = vehicle._blocked || trafficBlockedAhead(vehicle, bucket);

    // Corner discipline: slow for bends and hug the carriageway.
    const cornerPoint = applyCornerDiscipline(vehicle, route);
    const cornerScale = vehicle._cornerScale || 1;

    // Stuck recovery: back up briefly, then respawn-fade as a last resort.
    if (blocked && vehicle.speed < TRAFFIC_STUCK_SPEED) {
      vehicle._stuckTimer += dt;
    } else {
      vehicle._stuckTimer = 0;
    }
    if (vehicle._reverseTimer > 0) {
      vehicle._reverseTimer -= dt;
      vehicle.trafficProgress = (vehicle.trafficProgress - vehicle.trafficSpeed * 0.6 * dt + route.totalLength) % route.totalLength;
    } else if (vehicle._stuckTimer > TRAFFIC_STUCK_TIME) {
      vehicle._reverseTimer = TRAFFIC_REVERSE_TIME;
      vehicle._stuckTimer = 0;
      // Last-resort: nudge to the next route sample so it isn't wedged forever.
      vehicle.trafficProgress = (vehicle.trafficProgress + TRAFFIC_FOLLOW_GAP) % route.totalLength;
    } else if (!blocked) {
      vehicle.trafficProgress = (vehicle.trafficProgress + vehicle.trafficSpeed * cornerScale * dt) % route.totalLength;
    }
    vehicle.speed = blocked ? 0 : vehicle.trafficSpeed * cornerScale;

    const point = routePoint(route, vehicle.trafficProgress);
    const drift = (point.x - cornerPoint.x) * Math.cos(point.yaw) + (point.z - cornerPoint.z) * -Math.sin(point.yaw);
    vehicle._laneDrift = drift;
    const nx = point.x, nz = point.z;
    resolveTrafficSlide(vehicle, nx, nz);

    let yawDiff = point.yaw - vehicle.yaw;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    vehicle.yaw += yawDiff * Math.min(1, dt * 5);
    vehicle.root.position.set(vehicle.x, vehicle.y, vehicle.z);
    vehicle.root.rotation.y = vehicle.yaw;
    vehicle.wheelSpinners.forEach((wheel) => { wheel.rotation.x += ((blocked ? 0 : vehicle.speed) * dt) / 0.38; });

    // Keep the driver with the near chassis and only show it at near/mid LOD.
    const driver = vehicle.driver;
    if (driver && driver.mesh) {
      const ddx = vehicle.x - camera.position.x, ddz = vehicle.z - camera.position.z;
      driver.mesh.visible = (ddx * ddx + ddz * ddz) < VEHICLE_LOD_FAR2;
    }
  }
  for (let index = ejectedDrivers.length - 1; index >= 0; index--) {
    const driver = ejectedDrivers[index];
    driver.timer -= dt;
    if (driver.timer <= 0) {
      scene.remove(driver.mesh);
      freeGeo(driver.mesh);
      ejectedDrivers.splice(index, 1);
      continue;
    }
    if (driver.ejectTimer > 0) {
      driver.ejectTimer = Math.max(0, driver.ejectTimer - dt);
      driver.vy -= 16 * dt;
      driver.x += driver.vx * dt;
      driver.y += driver.vy * dt;
      driver.z += driver.vz * dt;
      const progress = 1 - driver.ejectTimer / 0.72;
      driver.mesh.rotation.z = Math.sin(progress * Math.PI) * 0.85;
      driver.mesh.rotation.x = -0.25 - Math.sin(progress * Math.PI) * 0.45;
      driver.mesh.userData.armL.rotation.x = -1.8 + Math.sin(progress * 13) * 0.45;
      driver.mesh.userData.armR.rotation.x = -1.8 - Math.sin(progress * 13) * 0.45;
      driver.mesh.position.set(driver.x, driver.y, driver.z);
      if (driver.ejectTimer <= 0) {
        driver.y = computeSupportFloor(driver.x, driver.z, driver.y, player.radius) + 0.02;
        driver.vy = 0;
        driver.mesh.rotation.set(0, driver.yaw, 0);
        driver.mesh.userData.armL.rotation.set(0, 0, 0);
        driver.mesh.userData.armR.rotation.set(0, 0, 0);
      }
      continue;
    }
    driver.x += Math.sin(driver.yaw) * 2.2 * dt;
    driver.z += Math.cos(driver.yaw) * 2.2 * dt;
    driver.mesh.position.set(driver.x, driver.y, driver.z);
    const step = Math.sin((8 - driver.timer) * 9) * 0.45;
    driver.mesh.userData.legL.rotation.x = step;
    driver.mesh.userData.legR.rotation.x = -step;
  }
}

export function adoptTrafficProgress() {
  for (const vehicle of trafficCars) {
    if (!vehicle.isTraffic) continue;
    const route = vehicle.trafficRoute || cityRoute;
    let best = vehicle.trafficProgress || 0, bd = Infinity;
    for (let d = 0; d < route.totalLength; d += 2) {
      const p = routePoint(route, d);
      const dist = Math.hypot(p.x - vehicle.x, p.z - vehicle.z);
      if (dist < bd) { bd = dist; best = d; }
    }
    vehicle.trafficProgress = best;
  }
}

Object.assign(hooks, { mpAdoptTraffic: adoptTrafficProgress });
