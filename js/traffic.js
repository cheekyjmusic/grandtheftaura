import * as THREE from 'three';
import { AO, collidesHorizontally, computeSupportFloor, gameState, hooks, npcs, player, pushFeed, terrainH } from './state.js';
import { camera, scene } from './engine.js';
import { sfx } from './audio.js';
import { freeGeo } from './items.js';
import { getPlacement, querySolidBoxes } from './worldkit.js';
import { buildNpcMeshRaw } from './npcs.js';
import { buildSportsCar, buildVehicle, vehicles, VEHICLE_LOD_FAR2 } from './vehicles.js';
import { coupleTrailerToTruck } from './vehicleModels.js';

const trafficCars = [];
const ejectedDrivers = [];

import { makeSlicer, yieldToMain as yieldFrame } from './yield.js';

const TRAFFIC_LOD_DIST = 140;
const TRAFFIC_LOD_DIST_SQ = TRAFFIC_LOD_DIST * TRAFFIC_LOD_DIST;
const TRAFFIC_LOD_INTERVAL = 0.25;

const TRAFFIC_PROBE_HEIGHT = 1.5;
const TRAFFIC_PROBE_RADIUS = 0.9;
const TRAFFIC_LATERAL_CLEAR = 1.7;

const TRAFFIC_CURVE_LOOKAHEAD = 14.0;
const TRAFFIC_OBSTACLE_PROBE = 11.0;
const TRAFFIC_OBSTACLE_INTERVAL = 0.08;
const TRAFFIC_STUCK_SPEED = 0.5;
const TRAFFIC_STUCK_TIME = 2.2;
const TRAFFIC_REVERSE_TIME = 1.05;
const TRAFFIC_LANE_OFFSET = 2.6;
const TRAFFIC_PASS_OFFSET = -3.4;

let _trafficGlass = null;
function trafficGlassMaterial() {
  if (!_trafficGlass) {
    _trafficGlass = new THREE.MeshStandardMaterial({
      color: 0x355663, envMapIntensity: 1.95,
      metalness: 0.30, roughness: 0.08, transparent: true, opacity: 0.49,
      depthWrite: false, side: THREE.DoubleSide
    });
    _trafficGlass.userData.vehicleWindow = true;
    _trafficGlass.userData.authoredPBR = true;
  }
  return _trafficGlass;
}

function getVehicleDimensions(v) {
  if (v.isTrailer) return { hx: 1.25, hz: 4.8, frontOffset: 4.8, wheelR: 0.48 };
  if (v.isSemiTruck) return { hx: 1.25, hz: 3.6, frontOffset: 3.8, wheelR: 0.52 };
  if (v.isBus) return { hx: 1.15, hz: 2.8, frontOffset: 2.9, wheelR: 0.44 };
  return { hx: 0.96, hz: 2.15, frontOffset: 2.2, wheelR: 0.38 };
}

function playTrafficHorn(v) {
  if (!sfx || !sfx.enabled || typeof sfx.tone !== 'function') return;
  const dist = Math.hypot(v.x - player.x, v.z - player.z);
  if (dist > 45) return;
  const vol = Math.max(0.015, 0.09 * (1 - dist / 45));
  const pitch = v.isSemiTruck || v.isBus ? 185 : 340;
  sfx.tone(pitch, pitch * 0.96, 0.22, 'sawtooth', vol);
}

function offsetLoop(points, offset) {
  const n = points.length;
  if (n < 3 || !offset) return points.map((p) => [p[0], p[1]]);
  const normals = [];
  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    // Right-hand lane normal (-fz, fx)
    normals.push([-dz / len, dx / len]);
  }
  const out = [];
  const maxMiter = Math.abs(offset) * 2.5;
  for (let i = 0; i < n; i++) {
    const nPrev = normals[(i - 1 + n) % n];
    const nCurr = normals[i];
    const mx = nPrev[0] + nCurr[0];
    const mz = nPrev[1] + nCurr[1];
    const denom = Math.max(0.35, 1 + (nPrev[0] * nCurr[0] + nPrev[1] * nCurr[1]));
    const scale = Math.max(-maxMiter, Math.min(maxMiter, offset / denom));
    out.push([points[i][0] + mx * scale, points[i][1] + mz * scale]);
  }
  return out;
}

function createRoute(points) {
  const lengths = points.map((point, index) => {
    const next = points[(index + 1) % points.length];
    return Math.hypot(next[0] - point[0], next[1] - point[1]);
  });
  const totalLength = lengths.reduce((sum, length) => sum + length, 0);
  return { points, lengths, totalLength };
}

function createTwoWayRoutes(points, laneOffset = TRAFFIC_LANE_OFFSET) {
  const fwd = createRoute(offsetLoop(points, laneOffset));
  const rev = createRoute(offsetLoop(points.slice().reverse(), laneOffset));
  fwd.pairedRoute = rev;
  rev.pairedRoute = fwd;
  return [fwd, rev];
}

const [cityRoute, cityRouteRev] = createTwoWayRoutes([[-120, -168], [120, -168], [120, 72], [-120, 72]]);
const [southRoute, southRouteRev] = createTwoWayRoutes([[-120, -528], [120, -528], [120, -192], [-120, -192]]);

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

function makeAutoGlassMaterial() {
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

function seatTrafficDriver(vehicle, driverMesh, colorIndex) {
  applyRealVehicleGlass(vehicle);

  const camSeat = vehicle.cameraSeat;
  const seat = camSeat && typeof camSeat.clone === 'function' ? camSeat.clone() : new THREE.Vector3(-0.42, 1.02, 0.12);
  const isBus = Boolean(vehicle.isBus);
  const isTruck = Boolean(vehicle.isSemiTruck);
  const headTop = isBus ? 2.05 : isTruck ? 2.55 : 1.42;
  const driverScale = isBus ? 0.72 : isTruck ? 0.78 : 0.52;

  const HEAD_H = 1.62;
  driverMesh.scale.setScalar(driverScale);
  driverMesh.position.set(seat.x, headTop - HEAD_H * driverScale, seat.z);
  driverMesh.userData.armL.rotation.x = -0.95;
  driverMesh.userData.armR.rotation.x = -0.95;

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
  vehicle._blockReason = null;
  vehicle._blockTimer = 0;
  vehicle._hornCooldown = 0;
  vehicle._stuckTimer = 0;
  vehicle._reverseTimer = 0;
  vehicle._reverseSteer = 0;
  vehicle._laneShift = 0;
  vehicle._laneShiftTarget = 0;
  vehicle._passHoldTimer = 0;
  vehicle._leadSpeed = speed;
  vehicle._leadDist = Infinity;

  const skins = [0xf1c27d, 0xb77955, 0xd99b72, 0x8d5524, 0xe0ac69];
  const driverMesh = buildNpcMeshRaw(0x334155, 0x0f172a, null, {
    age: 'adult',
    id: driverId,
    skin: skins[colorIndex % skins.length]
  });
  seatTrafficDriver(vehicle, driverMesh, colorIndex);
  vehicle.driver = { name: `${vehicle.name} DRIVER`, mesh: driverMesh, ejected: false };
}

const EXTRA_ROUTES = [
  { name: 'EASTGATE',      n: 6, speed: 6.4, twoWay: true,  pts: [[212, -122], [464, -122], [464, -542], [212, -542]] },
  { name: 'WEST LOS AURA', n: 4, speed: 6.2, twoWay: true,  pts: [[-338, 424], [-234, 424], [-234, 744], [-338, 744]] },
  { name: 'PORT',          n: 5, speed: 6.6, twoWay: true,  pts: [[506, 438], [758, 438], [758, 858], [506, 858]] },
  { name: 'NORTH LA W',    n: 4, speed: 6.0, twoWay: true,  pts: [[-312, 838], [-60, 838], [-60, 1006], [-312, 1006]] },
  { name: 'NORTH LA E',    n: 4, speed: 6.0, twoWay: true,  pts: [[188, 838], [440, 838], [440, 1006], [188, 1006]] },
  { name: 'ROUTE 40',      n: 6, speed: 11.5, twoWay: false, pts: [[360, 43], [430, 45], [520, 53], [610, 61], [700, 81], [760, 93], [830, 79], [900, 53], [900, 47], [830, 73], [760, 87], [700, 75], [610, 55], [520, 47], [430, 39], [360, 37]] },
  { name: 'DUSTBOWL',      n: 3, speed: 9.5, twoWay: false, pts: [[444, -100], [520, -112], [590, -164], [630, -224], [645, -290], [690, -350], [720, -430], [706, -520], [712, -520], [726, -430], [696, -350], [651, -290], [636, -230], [596, -170], [526, -122], [444, -92]] },
  { name: 'TOKYO N',       n: 6, speed: 6.4, twoWay: true,  pts: [[1890, 806], [2220, 806], [2220, 1010], [1890, 1010]] },
  { name: 'TOKYO S',       n: 4, speed: 6.4, twoWay: true,  pts: [[1890, 294], [2220, 294], [2220, 474], [1890, 474]] },
  { name: 'TOKYO CORE',    n: 6, speed: 6.0, twoWay: true,  pts: [[1890, 490], [2190, 490], [2190, 790], [1890, 790]] }
];

function* extraRegionTraffic() {
  const paint = [[0x2563eb, 0xe2e8f0], [0x16a34a, 0xf8fafc], [0x7c3aed, 0xfacc15], [0x334155, 0x38bdf8], [0xb91c1c, 0xf8fafc], [0xf59e0b, 0x111827]];
  let id = 900, k = 0;
  for (const R of EXTRA_ROUTES) {
    const routes = R.twoWay ? createTwoWayRoutes(R.pts) : [createRoute(R.pts)];
    for (let i = 0; i < R.n; i++) {
      const route = routes[i % routes.length];
      const laneSlot = Math.floor(i / routes.length);
      const laneCount = Math.ceil(R.n / routes.length);
      const progress = 30 + (route.totalLength / Math.max(1, laneCount)) * laneSlot;
      const point = routePoint(route, progress);
      const c = paint[(k + i) % paint.length];
      const vehicle = buildSportsCar({ name: `${R.name} TRAFFIC ${i + 1}`, bodyHex: c[0], accentHex: c[1], x: point.x, z: point.z, yaw: point.yaw, isCoupe: (k + i) % 2 === 0 });
      attachTrafficDriver(vehicle, route, progress, R.speed + (i % 3) * 0.5, id++, k + i);
      trafficCars.push(vehicle);
      yield;
    }
    k++;
  }
}

let initialized = false;

export function buildCityTraffic() {
  if (initialized) return trafficCars;
  initialized = true;

  const paint = [[0x2563eb, 0xe2e8f0], [0x16a34a, 0xf8fafc], [0x7c3aed, 0xfacc15], [0x334155, 0x38bdf8]];
  [24, 96, 168, 240, 312, 384, 456, 528, 600, 672, 744, 816].forEach((progress, index) => {
    const laneRoute = index % 2 === 0 ? cityRoute : cityRouteRev;
    const laneProg = (progress * 1.15) % laneRoute.totalLength;
    const point = routePoint(laneRoute, laneProg);
    const vehicle = buildSportsCar({
      name: `SUNNYVALE TRAFFIC ${index + 1}`,
      bodyHex: paint[index % paint.length][0], accentHex: paint[index % paint.length][1],
      x: point.x, z: point.z, yaw: point.yaw, isCoupe: index % 2 === 0
    });
    attachTrafficDriver(vehicle, laneRoute, laneProg, 6.4 + (index % 3) * 0.6, 700 + index, index);
    vehicle.driver.name = `SUNNYVALE DRIVER ${index + 1}`;
    trafficCars.push(vehicle);
  });

  [48, 160, 272, 384, 496, 608].forEach((progress, index) => {
    const laneRoute = index % 2 === 0 ? southRoute : southRouteRev;
    const laneProg = (progress * 1.15) % laneRoute.totalLength;
    const point = routePoint(laneRoute, laneProg);
    const vehicle = buildSportsCar({
      name: `SUNNYVALE SOUTH TRAFFIC ${index + 1}`,
      bodyHex: paint[(index + 2) % paint.length][0],
      accentHex: paint[(index + 2) % paint.length][1],
      x: point.x, z: point.z, yaw: point.yaw, isCoupe: index % 2 === 1
    });
    attachTrafficDriver(vehicle, laneRoute, laneProg, 6.1 + (index % 3) * 0.6, 720 + index, index + 2);
    vehicle.driver.name = `SOUTH DRIVER ${index + 1}`;
    trafficCars.push(vehicle);
  });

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
    [tx + 37, tz - 144],
    [tx + 37, tz + 144],
    [tx - 20, tz + 144]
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
      vehicle.isBus = true;
      decorateShuttleBus(vehicle);
    } else {
      decorateTaxi(vehicle);
    }

    vehicle.isTraffic = true;
    vehicle.trafficRoute = spec.route;
    vehicle.trafficProgress = spec.progress;
    vehicle.trafficSpeed = spec.speed;
    vehicle.speed = spec.speed;
    vehicle._probePhase = (spec.driverId % 10) / 10;
    vehicle._blocked = false;
    vehicle._blockReason = null;
    vehicle._blockTimer = 0;
    vehicle._hornCooldown = 0;
    vehicle._stuckTimer = 0;
    vehicle._reverseTimer = 0;

    const driverMesh = buildNpcMeshRaw(isBus ? 0x0369a1 : 0x334155, 0x0f172a, null, {
      age: 'adult',
      id: spec.driverId,
      skin: [0xf1c27d, 0xb77955, 0xd99b72, 0x8d5524, 0xe0ac69][i % 5]
    });
    seatTrafficDriver(vehicle, driverMesh, i);

    vehicle.driver = { name: `${spec.name} DRIVER`, mesh: driverMesh, ejected: false };
    trafficCars.push(vehicle);
  });

  const streamColors = [[0x0ea5e9, 0xf8fafc], [0xdc2626, 0x111827], [0x16a34a, 0xf8fafc], [0xf59e0b, 0x111827]];

  const [dtRoute, dtRouteRev] = createTwoWayRoutes([[-108, 468], [124, 468], [124, 660], [-108, 660]]);
  [40, 140, 240, 340, 440, 540].forEach((progress, index) => {
    const laneRoute = index % 2 === 0 ? dtRoute : dtRouteRev;
    const laneProg = progress % laneRoute.totalLength;
    const point = routePoint(laneRoute, laneProg);
    const vehicle = buildSportsCar({
      name: `DOWNTOWN TRAFFIC ${index + 1}`,
      bodyHex: streamColors[index % streamColors.length][0],
      accentHex: streamColors[index % streamColors.length][1],
      x: point.x, z: point.z, yaw: point.yaw, isCoupe: index % 2 === 0
    });
    attachTrafficDriver(vehicle, laneRoute, laneProg, 6.8 + (index % 3) * 0.5, 760 + index, index);
    trafficCars.push(vehicle);
  });

  for (const _ of extraRegionTraffic()) { /* synchronous build */ }

  const fwyRoute = createRoute([[146.5, -170], [146.5, 900], [157.5, 900], [157.5, -170]]);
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

  const svSemiPoint = routePoint(cityRouteRev, 200);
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
  attachTrafficDriver(svSemi, cityRouteRev, 200, 7.2, 792, 1);
  trafficCars.push(svSemi);

  const svSouthSemiPoint = routePoint(southRouteRev, 320);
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
  attachTrafficDriver(svSouthSemi, southRouteRev, 320, 6.8, 793, 2);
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

  return trafficCars;
}

export async function buildCityTrafficAsync({ onProgress = null } = {}) {
  if (initialized) return trafficCars;
  initialized = true;

  const slice = makeSlicer(7);
  const buildEach = async (rows, build) => {
    for (let i = 0; i < rows.length; i++) { build(rows[i], i); await slice(); }
  };
  const paint = [[0x2563eb, 0xe2e8f0], [0x16a34a, 0xf8fafc], [0x7c3aed, 0xfacc15], [0x334155, 0x38bdf8]];

  await buildEach([24, 96, 168, 240, 312, 384, 456, 528, 600, 672, 744, 816], (progress, index) => {
    const laneRoute = index % 2 === 0 ? cityRoute : cityRouteRev;
    const laneProg = (progress * 1.15) % laneRoute.totalLength;
    const point = routePoint(laneRoute, laneProg);
    const vehicle = buildSportsCar({
      name: `SUNNYVALE TRAFFIC ${index + 1}`,
      bodyHex: paint[index % paint.length][0], accentHex: paint[index % paint.length][1],
      x: point.x, z: point.z, yaw: point.yaw, isCoupe: index % 2 === 0
    });
    attachTrafficDriver(vehicle, laneRoute, laneProg, 6.4 + (index % 3) * 0.6, 700 + index, index);
    vehicle.driver.name = `SUNNYVALE DRIVER ${index + 1}`;
    trafficCars.push(vehicle);
  });
  if (onProgress) await onProgress(1, 5);
  await yieldFrame();

  await buildEach([48, 160, 272, 384, 496, 608], (progress, index) => {
    const laneRoute = index % 2 === 0 ? southRoute : southRouteRev;
    const laneProg = (progress * 1.15) % laneRoute.totalLength;
    const point = routePoint(laneRoute, laneProg);
    const vehicle = buildSportsCar({
      name: `SUNNYVALE SOUTH TRAFFIC ${index + 1}`,
      bodyHex: paint[(index + 2) % paint.length][0],
      accentHex: paint[(index + 2) % paint.length][1],
      x: point.x, z: point.z, yaw: point.yaw, isCoupe: index % 2 === 1
    });
    attachTrafficDriver(vehicle, laneRoute, laneProg, 6.1 + (index % 3) * 0.6, 720 + index, index + 2);
    vehicle.driver.name = `SOUTH DRIVER ${index + 1}`;
    trafficCars.push(vehicle);
  });
  if (onProgress) await onProgress(2, 5);
  await yieldFrame();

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
  await buildEach(parkBlocks, ([bx, bz], index) => {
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
    [tx + 37, tz - 144],
    [tx + 37, tz + 144],
    [tx - 20, tz + 144]
  ]);

  const airportFleet = [
    { type: 'bus',  name: 'LAX SHUTTLE BUS 1', route: laxDeparturesRoute, progress: 40,  speed: 6.2, driverId: 710 },
    { type: 'bus',  name: 'LAX SHUTTLE BUS 2', route: laxDeparturesRoute, progress: 410, speed: 6.0, driverId: 711 },
    { type: 'taxi', name: 'LAX CAB 101',       route: laxDeparturesRoute, progress: 220, speed: 7.4, driverId: 712 },
    { type: 'taxi', name: 'LAX CAB 204',       route: laxArrivalsRoute,   progress: 90,  speed: 7.2, driverId: 713 },
    { type: 'bus',  name: 'LAX TERMINAL LINK', route: laxArrivalsRoute,   progress: 390, speed: 5.9, driverId: 714 }
  ];

  await buildEach(airportFleet, (spec, i) => {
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
      vehicle.isBus = true;
      decorateShuttleBus(vehicle);
    } else {
      decorateTaxi(vehicle);
    }

    vehicle.isTraffic = true;
    vehicle.trafficRoute = spec.route;
    vehicle.trafficProgress = spec.progress;
    vehicle.trafficSpeed = spec.speed;
    vehicle.speed = spec.speed;
    vehicle._probePhase = (spec.driverId % 10) / 10;
    vehicle._blocked = false;
    vehicle._blockReason = null;
    vehicle._blockTimer = 0;
    vehicle._hornCooldown = 0;
    vehicle._stuckTimer = 0;
    vehicle._reverseTimer = 0;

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

  const streamColors = [[0x0ea5e9, 0xf8fafc], [0xdc2626, 0x111827], [0x16a34a, 0xf8fafc], [0xf59e0b, 0x111827]];

  const [dtRoute, dtRouteRev] = createTwoWayRoutes([[-108, 468], [124, 468], [124, 660], [-108, 660]]);
  await buildEach([40, 140, 240, 340, 440, 540], (progress, index) => {
    const laneRoute = index % 2 === 0 ? dtRoute : dtRouteRev;
    const laneProg = progress % laneRoute.totalLength;
    const point = routePoint(laneRoute, laneProg);
    const vehicle = buildSportsCar({
      name: `DOWNTOWN TRAFFIC ${index + 1}`,
      bodyHex: streamColors[index % streamColors.length][0],
      accentHex: streamColors[index % streamColors.length][1],
      x: point.x, z: point.z, yaw: point.yaw, isCoupe: index % 2 === 0
    });
    attachTrafficDriver(vehicle, laneRoute, laneProg, 6.8 + (index % 3) * 0.5, 760 + index, index);
    trafficCars.push(vehicle);
  });

  for (const _ of extraRegionTraffic()) await slice();

  const fwyRoute = createRoute([[146.5, -170], [146.5, 900], [157.5, 900], [157.5, -170]]);
  await buildEach([60, 220, 380, 540, 700, 860], (progress, index) => {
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
  await slice();

  const svSemiPoint = routePoint(cityRouteRev, 200);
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
  attachTrafficDriver(svSemi, cityRouteRev, 200, 7.2, 792, 1);
  trafficCars.push(svSemi);
  await slice();

  const svSouthSemiPoint = routePoint(southRouteRev, 320);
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
  attachTrafficDriver(svSouthSemi, southRouteRev, 320, 6.8, 793, 2);
  trafficCars.push(svSouthSemi);
  await slice();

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
  let exitSide = -1;
  let exitPosition = vehicle.root.localToWorld(new THREE.Vector3(-1.55, 0.16, 0.4));
  if (collidesHorizontally(exitPosition.x, exitPosition.z, exitPosition.y + 0.2, 1.7, 0.35)) {
    exitSide = 1;
    exitPosition = vehicle.root.localToWorld(new THREE.Vector3(1.55, 0.16, 0.4));
  }
  scene.attach(driver.mesh);
  driver.mesh.scale.setScalar(1);
  driver.mesh.position.copy(exitPosition);
  const exitYaw = vehicle.yaw + (exitSide * Math.PI) / 2;
  driver.mesh.rotation.set(0, exitYaw, 0);
  driver.x = exitPosition.x;
  driver.y = exitPosition.y;
  driver.z = exitPosition.z;
  driver.yaw = exitYaw;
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

function wrapYawDiff(a) {
  let d = a % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function getCornerSpeedScale(vehicle, route) {
  const spd = Math.max(4.0, Math.abs(vehicle.speed || vehicle.trafficSpeed || 6));
  const nearAhead = Math.min(8.0, spd * 0.75);
  const midAhead = Math.min(16.0, spd * 1.45);
  const p0 = routePoint(route, vehicle.trafficProgress);
  const p1 = routePoint(route, vehicle.trafficProgress + nearAhead);
  const p2 = routePoint(route, vehicle.trafficProgress + midAhead);
  const c1 = Math.abs(wrapYawDiff(p1.yaw - p0.yaw));
  const c2 = Math.abs(wrapYawDiff(p2.yaw - p1.yaw)) * 0.72;
  const maxCurve = Math.max(c1, c2);
  return Math.max(0.36, 1 - maxCurve * 0.70);
}

function isStaticBoxBlocked(px, pz, baseY, r) {
  const boxes = querySolidBoxes(px - r, px + r, pz - r, pz + r);
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    let surfaceY = b.maxY;
    if (b.ramp && b.heightAt) surfaceY = b.heightAt(px, pz);
    if (surfaceY <= baseY + 0.65) continue;
    if (b.minX < px + r && b.maxX > px - r && b.minZ < pz + r && b.maxZ > pz - r &&
        b.minY < baseY + TRAFFIC_PROBE_HEIGHT && b.maxY > baseY) return true;
  }
  return false;
}

function senseSideClear(vehicle, sideOffset) {
  const fx = Math.sin(vehicle.yaw), fz = Math.cos(vehicle.yaw);
  const rx = -fz, rz = fx;
  const baseY = (Number.isFinite(vehicle.y) ? vehicle.y : 0.2) + 0.45;
  const dim = getVehicleDimensions(vehicle);

  for (let d = -2.0; d <= dim.frontOffset + 12.0; d += 3.5) {
    const px = vehicle.x + fx * d + rx * sideOffset;
    const pz = vehicle.z + fz * d + rz * sideOffset;
    if (isStaticBoxBlocked(px, pz, baseY, TRAFFIC_PROBE_RADIUS)) return false;
  }

  for (let i = 0; i < vehicles.length; i++) {
    const other = vehicles[i];
    if (!other || other === vehicle) continue;
    if (Math.abs((other.y || 0) - (vehicle.y || 0)) > 2.5) continue;
    const dx = other.x - vehicle.x, dz = other.z - vehicle.z;
    const ahead = dx * fx + dz * fz;
    const lat = dx * rx + dz * rz;
    const otherDim = getVehicleDimensions(other);
    if (Math.abs(lat - sideOffset) < dim.hx + otherDim.hx + 0.65) {
      if (ahead > -(dim.hz + otherDim.hz + 2.5) && ahead < dim.frontOffset + otherDim.frontOffset + 15.0) {
        return false;
      }
    }
  }
  return true;
}

function senseRearClear(vehicle) {
  const fx = Math.sin(vehicle.yaw), fz = Math.cos(vehicle.yaw);
  const rx = -fz, rz = fx;
  const dim = getVehicleDimensions(vehicle);
  const baseY = (Number.isFinite(vehicle.y) ? vehicle.y : 0.2) + 0.45;
  if (isStaticBoxBlocked(vehicle.x - fx * (dim.hz + 2.2), vehicle.z - fz * (dim.hz + 2.2), baseY, TRAFFIC_PROBE_RADIUS)) {
    return false;
  }
  for (let i = 0; i < vehicles.length; i++) {
    const other = vehicles[i];
    if (!other || other === vehicle) continue;
    if (Math.abs((other.y || 0) - (vehicle.y || 0)) > 2.5) continue;
    const dx = other.x - vehicle.x, dz = other.z - vehicle.z;
    const behind = -(dx * fx + dz * fz);
    const lat = Math.abs(dx * rx + dz * rz);
    if (behind > 0 && behind < dim.hz + getVehicleDimensions(other).frontOffset + 3.2 && lat < dim.hx + 1.0) {
      return false;
    }
  }
  return true;
}

function senseTrafficAhead(vehicle, bucket) {
  const fx = Math.sin(vehicle.yaw), fz = Math.cos(vehicle.yaw);
  const rx = -fz, rz = fx;
  const dim = getVehicleDimensions(vehicle);
  const frontOffset = dim.frontOffset;
  const baseY = (Number.isFinite(vehicle.y) ? vehicle.y : 0.2) + 0.45;
  const spd = Math.max(0, vehicle.speed || 0);
  const lookDist = frontOffset + TRAFFIC_OBSTACLE_PROBE + spd * 1.15;

  let best = { blocked: false, reason: null, dist: Infinity, leadSpeed: Infinity, oncoming: false };
  const consider = (dist, leadSpeed, reason, oncoming = false) => {
    if (dist < best.dist) {
      best = { blocked: true, reason, dist, leadSpeed, oncoming };
    }
  };

  // 1. Static world geometry ahead
  for (let d = frontOffset + 0.8; d <= frontOffset + 7.5; d += 1.6) {
    const px = vehicle.x + fx * d, pz = vehicle.z + fz * d;
    if (isStaticBoxBlocked(px, pz, baseY, TRAFFIC_PROBE_RADIUS)) {
      consider(d - frontOffset, 0, 'world', false);
      break;
    }
  }

  // 2. Player on foot
  const activePlayerCar = gameState.inCar ? vehicles[gameState.activeCarIndex] : null;
  if (!activePlayerCar) {
    const pdx = player.x - vehicle.x, pdz = player.z - vehicle.z;
    const ahead = pdx * fx + pdz * fz;
    if (ahead > frontOffset * 0.6 && ahead < lookDist + 2.0 && Math.abs(player.y - (vehicle.y || 0)) < 2.5) {
      const lateral = Math.abs(pdx * rx + pdz * rz);
      if (lateral < dim.hx + 1.0) consider(Math.max(0, ahead - frontOffset), 0, 'player', false);
    }
  }

  // 3. Same-route traffic ahead (smooth speed matching)
  if (bucket) {
    for (let i = 0; i < bucket.length; i++) {
      const other = bucket[i];
      if (other === vehicle || !other.isTraffic) continue;
      const dx = other.x - vehicle.x, dz = other.z - vehicle.z;
      const ahead = dx * fx + dz * fz;
      if (ahead <= 0.5 || ahead > lookDist + 6.0) continue;
      const otherRear = getVehicleDimensions(other).hz;
      const clearDist = ahead - frontOffset - otherRear;
      if (clearDist < lookDist && Math.abs(dx * rx + dz * rz) < TRAFFIC_LATERAL_CLEAR) {
        consider(Math.max(0, clearDist), Math.max(0, other.speed || 0), 'traffic', false);
      }
    }
  }

  // 4. All other world vehicles (player car, parked vehicles, oncoming & cross-traffic intersections)
  for (let i = 0; i < vehicles.length; i++) {
    const other = vehicles[i];
    if (!other || other === vehicle) continue;
    if (other.isTraffic && other.trafficRoute === vehicle.trafficRoute) continue;
    if (Math.abs((other.y || 0) - (vehicle.y || 0)) > 2.5) continue;

    const dx = other.x - vehicle.x, dz = other.z - vehicle.z;
    const ahead = dx * fx + dz * fz;
    const lat = dx * rx + dz * rz;
    const otherDim = getVehicleDimensions(other);
    const otherSpd = Math.hypot(other.velX || 0, other.velZ || 0) || Math.abs(other.speed || 0);
    const ofx = Math.sin(other.yaw), ofz = Math.cos(other.yaw);
    const headingDot = fx * ofx + fz * ofz;
    const reason = other === activePlayerCar ? 'player' : 'vehicle';

    // 4a. Direct lane corridor (in-lane obstacles & oncoming wrong-way drivers)
    if (ahead > 0.4 && ahead < lookDist + 6.0 && Math.abs(lat) < dim.hx + otherDim.hx + 0.35) {
      const clearDist = Math.max(0, ahead - frontOffset - otherDim.hz);
      const isOncoming = headingDot < -0.55 && otherSpd > 1.5;
      consider(clearDist, isOncoming ? 0 : (headingDot > 0.5 ? otherSpd : 0), reason, isOncoming);
      continue;
    }

    // 4b. Intersection cross-traffic conflict prediction
    if (Math.abs(headingDot) < 0.45 && otherSpd > 1.2 && ahead > -2.0 && ahead < 22.0 && Math.abs(lat) < 22.0) {
      const denom = fx * ofz - fz * ofx;
      if (Math.abs(denom) > 0.25) {
        const tSelf = (dx * ofz - dz * ofx) / denom;
        const tOther = (dx * fz - dz * fx) / denom;
        if (tSelf > 1.5 && tSelf < 20.0 && tOther > -3.0 && tOther < 20.0) {
          const etaSelf = tSelf / Math.max(2.5, spd);
          const etaOther = Math.max(0, tOther) / Math.max(2.5, otherSpd);
          if (Math.abs(etaSelf - etaOther) < 1.35) {
            // Yield if other is already closer to the box or approaching from our right (lat > 0)
            const otherCloser = tOther < tSelf - 1.2;
            const onOurRight = lat > 0 && Math.abs(tOther - tSelf) <= 1.2;
            if (otherCloser || onOurRight) {
              consider(Math.max(0, tSelf - frontOffset - 2.6), 0, 'intersection', false);
            }
          }
        }
      }
    }
  }

  // 5. Police cruisers
  if (AO && Array.isArray(AO.cars)) {
    for (let i = 0; i < AO.cars.length; i++) {
      const copCar = AO.cars[i];
      if (!copCar || copCar.hp <= 0) continue;
      const dx = copCar.x - vehicle.x, dz = copCar.z - vehicle.z;
      const ahead = dx * fx + dz * fz;
      if (ahead > 0.5 && ahead < lookDist + 2.5 && Math.abs(dx * rx + dz * rz) < dim.hx + 1.1) {
        consider(Math.max(0, ahead - frontOffset - 2.2), 0, 'vehicle', false);
      }
    }
  }

  // 6. Pedestrians on the road ahead
  for (let i = 0; i < npcs.length; i++) {
    const n = npcs[i];
    if (!n || n.spawned === false || n.asleep) continue;
    const dx = n.x - vehicle.x, dz = n.z - vehicle.z;
    const ahead = dx * fx + dz * fz;
    if (ahead > frontOffset * 0.5 && ahead < lookDist && Math.abs((n.y || 0) - (vehicle.y || 0)) < 2.2) {
      if (Math.abs(dx * rx + dz * rz) < dim.hx + 0.75) {
        consider(Math.max(0, ahead - frontOffset - 0.8), 0, 'npc', false);
      }
    }
  }

  return best;
}

function syncProgressToPosition(vehicle, route) {
  const cur = vehicle.trafficProgress || 0;
  let best = cur;
  let bestD2 = Infinity;
  for (let offset = -18; offset <= 24; offset += 2) {
    const cand = ((cur + offset) % route.totalLength + route.totalLength) % route.totalLength;
    const p = routePoint(route, cand);
    const d2 = (p.x - vehicle.x) ** 2 + (p.z - vehicle.z) ** 2;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = cand;
    }
  }
  vehicle.trafficProgress = best;
}

function resolveTrafficSlide(vehicle, nx, nz) {
  const baseY = (Number.isFinite(vehicle.y) ? vehicle.y : 0.2) + 0.45;
  const r = TRAFFIC_PROBE_RADIUS;
  if (!isStaticBoxBlocked(nx, nz, baseY, r)) { vehicle.x = nx; vehicle.z = nz; return; }
  if (!isStaticBoxBlocked(nx, vehicle.z, baseY, r)) { vehicle.x = nx; return; }
  if (!isStaticBoxBlocked(vehicle.x, nz, baseY, r)) { vehicle.z = nz; return; }
}

export function updateCityTraffic(dt) {
  const guest = hooks.mpIsGuest ? hooks.mpIsGuest() : false;
  const mpActive = hooks.mpActive ? hooks.mpActive() : false;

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
        const wheelR = getVehicleDimensions(vehicle).wheelR;
        vehicle.wheelSpinners.forEach((wheel) => { wheel.rotation.x += ((vehicle.speed || 0) * dt) / wheelR; });
      }
      continue;
    }

    if (!vehicle.isTraffic || (gameState.inCar && vehicles[gameState.activeCarIndex] === vehicle)) continue;
    if (mpActive && hooks.mpCarOwner) {
      const idx = vehicles.indexOf(vehicle);
      const owner = hooks.mpCarOwner(idx);
      if (owner && owner !== hooks.mpLocalId()) continue;
    }

    const route = vehicle.trafficRoute || cityRoute;

    // Distant LOD: advance along route without heavy per-frame sensor work
    const ldx = vehicle.x - player.x, ldz = vehicle.z - player.z;
    vehicle._lodAcc = (vehicle._lodAcc || 0) + dt;
    if (ldx * ldx + ldz * ldz > TRAFFIC_LOD_DIST_SQ && vehicle._lodAcc < TRAFFIC_LOD_INTERVAL) {
      vehicle.trafficProgress = (vehicle.trafficProgress + vehicle.trafficSpeed * dt) % route.totalLength;
      const pLod = routePoint(route, vehicle.trafficProgress);
      vehicle.x = pLod.x;
      vehicle.z = pLod.z;
      vehicle.yaw = pLod.yaw;
      continue;
    }
    vehicle._lodAcc = 0;

    const bucket = routeBuckets ? routeBuckets.get(route) : null;

    // Staggered forward & intersection sensor
    vehicle._probeTimer = (vehicle._probeTimer || 0) - dt;
    if (vehicle._probeTimer <= 0) {
      vehicle._probeTimer = TRAFFIC_OBSTACLE_INTERVAL;
      const res = senseTrafficAhead(vehicle, bucket);
      vehicle._blocked = res.blocked;
      vehicle._blockReason = res.reason;
      vehicle._leadDist = res.dist;
      vehicle._leadSpeed = res.leadSpeed;
      vehicle._oncoming = res.oncoming;
    }
    const blocked = !!vehicle._blocked;
    const leadDist = Number.isFinite(vehicle._leadDist) ? vehicle._leadDist : Infinity;
    const leadSpeed = Number.isFinite(vehicle._leadSpeed) ? vehicle._leadSpeed : Infinity;

    // Horn honk when player or stopped vehicle blocks the lane
    vehicle._hornCooldown = Math.max(0, (vehicle._hornCooldown || 0) - dt);
    if (blocked && (vehicle._blockReason === 'player' || vehicle._oncoming)) {
      vehicle._blockTimer = (vehicle._blockTimer || 0) + dt;
      if (vehicle._blockTimer > 0.65 && vehicle._hornCooldown <= 0) {
        playTrafficHorn(vehicle);
        vehicle._hornCooldown = 5.0;
      }
    } else {
      vehicle._blockTimer = 0;
    }

    // Smart lane shift: pull right for oncoming wrong-way traffic, or pass left around stationary obstacles
    if (vehicle._oncoming && leadDist < 18.0) {
      vehicle._laneShiftTarget = 1.65;
      vehicle._passHoldTimer = 0.8;
    } else if (
      blocked &&
      leadSpeed < 0.6 &&
      leadDist < 13.0 &&
      (vehicle._blockReason === 'vehicle' || vehicle._blockReason === 'world' || vehicle._blockReason === 'player')
    ) {
      vehicle._stuckTimer = (vehicle._stuckTimer || 0) + dt;
      if (vehicle._stuckTimer > 0.75 && vehicle._laneShiftTarget === 0 && senseSideClear(vehicle, TRAFFIC_PASS_OFFSET)) {
        vehicle._laneShiftTarget = TRAFFIC_PASS_OFFSET;
        vehicle._passHoldTimer = 2.4;
        vehicle._stuckTimer = 0;
      }
    } else if (!blocked) {
      vehicle._stuckTimer = 0;
    }

    if (vehicle._passHoldTimer > 0) {
      vehicle._passHoldTimer -= dt;
      if (vehicle._passHoldTimer <= 0 && !blocked) {
        vehicle._laneShiftTarget = 0;
      }
    }

    const shiftRate = vehicle._laneShiftTarget !== 0 ? 3.2 : 2.2;
    const shiftDiff = vehicle._laneShiftTarget - (vehicle._laneShift || 0);
    vehicle._laneShift = (vehicle._laneShift || 0) + Math.max(-shiftRate * dt, Math.min(shiftRate * dt, shiftDiff));

    // Smooth IDM cruise + headway speed controller
    const cornerScale = getCornerSpeedScale(vehicle, route);
    const cruiseSpeed = vehicle.trafficSpeed * cornerScale;
    let targetSpeed = cruiseSpeed;

    if (blocked) {
      const curSpd = Math.max(0, vehicle.speed || 0);
      const minGap = vehicle._blockReason === 'intersection' ? 2.2 : 3.2;
      const desiredHeadway = minGap + curSpd * 1.15;
      if (leadDist <= minGap) {
        targetSpeed = 0;
      } else if (leadDist < desiredHeadway) {
        const ratio = Math.max(0, (leadDist - minGap) / Math.max(0.5, desiredHeadway - minGap));
        const matchSpd = Math.min(cruiseSpeed, leadSpeed);
        targetSpeed = matchSpd + (cruiseSpeed - matchSpd) * (ratio * ratio);
        if (leadSpeed < 0.5) targetSpeed = Math.min(targetSpeed, cruiseSpeed * ratio);
      }
    }

    // Reverse recovery only if boxed in and unable to pass laterally
    if (blocked && (vehicle.speed || 0) < TRAFFIC_STUCK_SPEED && vehicle._laneShiftTarget === 0) {
      vehicle._stuckTimer = (vehicle._stuckTimer || 0) + dt * 0.5;
    }

    if (vehicle._reverseTimer > 0) {
      vehicle._reverseTimer -= dt;
      targetSpeed = senseRearClear(vehicle) ? -vehicle.trafficSpeed * 0.42 : 0;
    } else if (vehicle._stuckTimer > TRAFFIC_STUCK_TIME) {
      if (senseRearClear(vehicle)) {
        vehicle._reverseTimer = TRAFFIC_REVERSE_TIME;
        vehicle._reverseSteer = senseSideClear(vehicle, TRAFFIC_PASS_OFFSET) ? -0.35 : 0.35;
        targetSpeed = -vehicle.trafficSpeed * 0.42;
      }
      vehicle._stuckTimer = 0;
    }

    // Smooth acceleration & braking
    const curSpeed = vehicle.speed || 0;
    const accelRate = targetSpeed < curSpeed ? 18.0 : 7.5;
    const deltaV = targetSpeed - curSpeed;
    const maxStep = accelRate * dt;
    vehicle.speed = Math.abs(deltaV) <= maxStep ? targetSpeed : curSpeed + Math.sign(deltaV) * maxStep;

    // Pure-pursuit lane steering + natural heading integration (eliminates rail-snapping & corner cutting)
    syncProgressToPosition(vehicle, route);
    const lookAheadDist = Math.min(13.5, Math.max(5.5, Math.abs(vehicle.speed) * 0.75 + 4.0));
    const steerPt = routePoint(route, vehicle.trafficProgress + lookAheadDist);
    const sRightX = -Math.cos(steerPt.yaw);
    const sRightZ = Math.sin(steerPt.yaw);
    const goalX = steerPt.x + sRightX * (vehicle._laneShift || 0);
    const goalZ = steerPt.z + sRightZ * (vehicle._laneShift || 0);

    let yawDiff = 0;
    if (vehicle.speed >= -0.05) {
      const desiredYaw = Math.atan2(goalX - vehicle.x, goalZ - vehicle.z);
      yawDiff = wrapYawDiff(desiredYaw - vehicle.yaw);
      const maxYawRate = (vehicle.isSemiTruck || vehicle.isBus) ? 1.85 : 2.55;
      const steerFactor = Math.min(1, Math.max(0.28, Math.abs(vehicle.speed) / 4.2));
      const yawStep = Math.max(-maxYawRate * dt, Math.min(maxYawRate * dt, yawDiff * Math.min(1, dt * 6.5) * steerFactor));
      vehicle.yaw = wrapYawDiff(vehicle.yaw + yawStep);
    } else {
      yawDiff = vehicle._reverseSteer || 0;
      vehicle.yaw = wrapYawDiff(vehicle.yaw + yawDiff * Math.abs(vehicle.speed) * 0.35 * dt);
    }

    const nx = vehicle.x + Math.sin(vehicle.yaw) * vehicle.speed * dt;
    const nz = vehicle.z + Math.cos(vehicle.yaw) * vehicle.speed * dt;
    resolveTrafficSlide(vehicle, nx, nz);
    vehicle.trafficProgress = ((vehicle.trafficProgress + Math.max(0, vehicle.speed) * dt) % route.totalLength + route.totalLength) % route.totalLength;

    vehicle.velX = Math.sin(vehicle.yaw) * vehicle.speed;
    vehicle.velZ = Math.cos(vehicle.yaw) * vehicle.speed;

    // Leave vehicle.y under vehicles.js control so suspension never fights or bounces
    vehicle.root.position.set(vehicle.x, vehicle.y, vehicle.z);
    vehicle.root.rotation.y = vehicle.yaw;

    const wheelR = getVehicleDimensions(vehicle).wheelR;
    vehicle.wheelSpinners.forEach((wheel) => { wheel.rotation.x += (vehicle.speed * dt) / wheelR; });
    const visualSteer = Math.max(-0.44, Math.min(0.44, yawDiff * 1.35));
    vehicle.steerAngle = visualSteer;
    if (Array.isArray(vehicle.wheelPivots)) {
      if (vehicle.wheelPivots[0]) vehicle.wheelPivots[0].rotation.y = visualSteer;
      if (vehicle.wheelPivots[1]) vehicle.wheelPivots[1].rotation.y = visualSteer;
    }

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
      const nx = driver.x + driver.vx * dt;
      const nz = driver.z + driver.vz * dt;
      if (!collidesHorizontally(nx, nz, driver.y + 0.2, 1.7, 0.32)) {
        driver.x = nx;
        driver.z = nz;
      }
      driver.y += driver.vy * dt;
      const progress = 1 - driver.ejectTimer / 0.72;
      driver.mesh.rotation.z = Math.sin(progress * Math.PI) * 0.85;
      driver.mesh.rotation.x = -0.25 - Math.sin(progress * Math.PI) * 0.45;
      driver.mesh.userData.armL.rotation.x = -1.8 + Math.sin(progress * 13) * 0.45;
      driver.mesh.userData.armR.rotation.x = -1.8 - Math.sin(progress * 13) * 0.45;
      driver.mesh.position.set(driver.x, driver.y, driver.z);
      if (driver.ejectTimer <= 0) {
        const th = terrainH(driver.x, driver.z);
        const sf = computeSupportFloor(driver.x, driver.z, driver.y + 0.4, player.radius);
        driver.y = (Number.isFinite(sf) && sf <= driver.y + 0.6 ? sf : th) + 0.02;
        driver.vy = 0;
        driver.mesh.rotation.set(0, driver.yaw, 0);
        driver.mesh.userData.armL.rotation.set(0, 0, 0);
        driver.mesh.userData.armR.rotation.set(0, 0, 0);
      }
      continue;
    }

    const walkNx = driver.x + Math.sin(driver.yaw) * 2.2 * dt;
    const walkNz = driver.z + Math.cos(driver.yaw) * 2.2 * dt;
    if (!collidesHorizontally(walkNx, walkNz, driver.y + 0.25, 1.7, 0.32, 0.45)) {
      driver.x = walkNx;
      driver.z = walkNz;
    } else {
      driver.yaw += Math.PI * 0.5;
    }
    const th = terrainH(driver.x, driver.z);
    const sf = computeSupportFloor(driver.x, driver.z, driver.y + 0.45, player.radius);
    driver.y = (Number.isFinite(sf) && sf <= driver.y + 0.6 ? sf : th) + 0.02;
    driver.mesh.rotation.y = driver.yaw;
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
    vehicle._laneShift = 0;
    vehicle._laneShiftTarget = 0;
  }
}

Object.assign(hooks, { mpAdoptTraffic: adoptTrafficProgress });