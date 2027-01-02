import { vehicleGlass } from './gpuWorld/glass.js';
import { limitAtStop } from './junctions.js';
import { REDROCK, LOS_AURA_DZ, I88, mountainRoad, roadC } from './worldPlan.js';
import * as THREE from 'three';
import { AO, collidesHorizontally, computeSupportFloor, gameState, hooks, npcs, player, pushFeed, terrainH } from './state.js';
import { camera, scene } from './engine.js';
import { sfx } from './audio.js';
import { freeGeo } from './items.js';
import { getPlacement, querySolidBoxes } from './worldkit.js';
import { buildNpcMeshRaw, setFaceMood } from './npcs.js';
import { poseNpcGuard } from './npcMotion.js';
import { startDriverPull } from './driverPull.js';
import { bodyHalfLength, bodyHalfWidth, buildSportsCar, buildVehicle, vehicles, VEHICLE_LOD_FAR2 } from './vehicles.js';
import { coupleTrailerToTruck } from './vehicleAssets.js';

import { makeSlicer, yieldToMain as yieldFrame } from './yield.js';
import { MONT_TRAFFIC } from './montLife.js';

function buildTrafficCar(cfg) {
  return buildSportsCar({ ...cfg, model: cfg.isBus ? undefined : 'traffic', isCoupe: false });
}

const trafficCars = [];
const ejectedDrivers = [];

const TRAFFIC_LOD_DIST = 140;
const TRAFFIC_LOD_DIST_SQ = TRAFFIC_LOD_DIST * TRAFFIC_LOD_DIST;
const TRAFFIC_LOD_FAR_DIST = 260;
const TRAFFIC_LOD_FAR_DIST_SQ = TRAFFIC_LOD_FAR_DIST * TRAFFIC_LOD_FAR_DIST;
const TRAFFIC_LOD_INTERVAL = 0.25;

const TRAFFIC_PROBE_HEIGHT = 1.5;
const TRAFFIC_PROBE_RADIUS = 0.9;
const TRAFFIC_LATERAL_CLEAR = 1.7;

const TRAFFIC_OBSTACLE_PROBE = 12.0;
const TRAFFIC_OBSTACLE_INTERVAL = 0.07;
const TRAFFIC_STUCK_SPEED = 0.5;
const TRAFFIC_STUCK_TIME = 2.2;
const TRAFFIC_REVERSE_TIME = 1.05;
const TRAFFIC_LANE_OFFSET = 2.6;
const TRAFFIC_PASS_OFFSET = -3.4;
const TRAFFIC_MAX_DT = 0.05;

// Pooled 2D spatial hash grids for zero-allocation broadphase queries
const GRID_CELL_SIZE = 32;
const GRID_INV_CELL = 1 / GRID_CELL_SIZE;
const _vehGrid = new Map();
const _vehGridUsed = [];
const _npcGrid = new Map();
const _npcGridUsed = [];

function gridKey(cx, cz) {
  return ((cx + 32768) << 16) | ((cz + 32768) & 0xffff);
}

function clearGrid(used) {
  for (let i = 0; i < used.length; i++) used[i].length = 0;
  used.length = 0;
}

function insertIntoGrid(grid, used, x, z, item) {
  const key = gridKey(Math.floor(x * GRID_INV_CELL), Math.floor(z * GRID_INV_CELL));
  let bucket = grid.get(key);
  if (!bucket) {
    bucket = [];
    grid.set(key, bucket);
  }
  if (bucket.length === 0) used.push(bucket);
  bucket.push(item);
}

// Reusable scratch objects to prevent per-frame GC churn
const _pt0 = { x: 0, z: 0, yaw: 0, segIdx: 0 };
const _ptSteer = { x: 0, z: 0, yaw: 0, segIdx: 0 };
const _projOut = { segIdx: 0, progress: 0, distSq: 0 };
const _senseResult = { blocked: false, reason: null, dist: Infinity, leadSpeed: Infinity, oncoming: false };
const _driverBox = new THREE.Box3();
const _driverSphere = new THREE.Sphere();

let _trafficGlass = null;
function trafficGlassMaterial() {
  if (!_trafficGlass) {
    _trafficGlass = new THREE.MeshStandardMaterial({
      color: 0x355663, envMapIntensity: 1.95,
      metalness: 0.30, roughness: 0.08, transparent: true, opacity: 0.49,
      depthWrite: false, side: THREE.DoubleSide
    });
    _trafficGlass.userData.vehicleWindow = true;
    vehicleGlass(_trafficGlass);
    _trafficGlass.userData.authoredPBR = true;
  }
  return _trafficGlass;
}

function getVehicleDimensions(v) {
  if (v._dim) return v._dim;
  const hx = bodyHalfWidth(v);
  const hz = bodyHalfLength(v);
  const wheelR = (v.wheelRadius || 0.38) * (v.carScale || 1);
  return v._dim = { hx, hz, frontOffset: hz, wheelR };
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
  const count = points.length;
  const lengths = new Array(count);
  const segX = new Float64Array(count);
  const segZ = new Float64Array(count);
  const segDx = new Float64Array(count);
  const segDz = new Float64Array(count);
  const segLen = new Float64Array(count);
  const invLen = new Float64Array(count);
  const invLenSq = new Float64Array(count);
  const cumLen = new Float64Array(count);
  const segYaw = new Float64Array(count);
  const segFx = new Float64Array(count);
  const segFz = new Float64Array(count);
  const segRightX = new Float64Array(count);
  const segRightZ = new Float64Array(count);

  let totalLength = 0;
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % count];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    const inv = len > 1e-6 ? 1 / len : 0;
    const fx = dx * inv;
    const fz = dz * inv;

    segX[i] = a[0];
    segZ[i] = a[1];
    segDx[i] = dx;
    segDz[i] = dz;
    segLen[i] = len;
    lengths[i] = len;
    invLen[i] = inv;
    invLenSq[i] = inv * inv;
    cumLen[i] = totalLength;
    segYaw[i] = Math.atan2(dx, dz);
    segFx[i] = fx;
    segFz[i] = fz;
    segRightX[i] = -fz;
    segRightZ[i] = fx;
    totalLength += len;
  }
  return {
    points, lengths, totalLength, count,
    segX, segZ, segDx, segDz, segLen, invLen, invLenSq, cumLen,
    segYaw, segFx, segFz, segRightX, segRightZ
  };
}

function createTwoWayRoutes(points, laneOffset = TRAFFIC_LANE_OFFSET) {
  const fwd = createRoute(offsetLoop(points, laneOffset));
  const rev = createRoute(offsetLoop(points.slice().reverse(), laneOffset));
  fwd.pairedRoute = rev;
  rev.pairedRoute = fwd;
  return [fwd, rev];
}

function mountainTrafficRoute() {
  // Follow the same centerline as the pavement. Turn around inside the
  // shoulders at the summit and on the straight approach to the pass.
  const center = [];
  for (let z = mountainRoad.from + 45; z >= mountainRoad.to + 24; z -= 3) {
    center.push([roadC(z), z]);
  }
  const radius = 6;
  const lanes = [[], []];
  const turns = [[], []];
  for (let i = 0; i < center.length; i++) {
    const [x, z] = center[i];
    const dx = roadC(z - 1) - roadC(z + 1);
    const length = Math.hypot(dx, 2);
    const nx = 2 / length, nz = dx / length;
    lanes[0].push([x + nx * radius, z + nz * radius]);
    lanes[1].push([x - nx * radius, z - nz * radius]);
    if (i === 0 || i === center.length - 1) {
      const end = i === 0 ? 1 : 0;
      for (let j = 1; j < 12; j++) {
        const angle = Math.PI * j / 12 + end * Math.PI;
        const across = radius * Math.cos(angle), along = radius * Math.sin(angle);
        turns[end].push([x + nx * across + nz * along, z + nz * across - nx * along]);
      }
    }
  }
  return createRoute([...lanes[0], ...turns[0], ...lanes[1].reverse(), ...turns[1]]);
}

function freewayTrafficRoute() {
  const west = I88.x - 5.5, east = I88.x + 5.5;
  const north = I88.northEnd - 10;
  const south = I88.deckStart + 15;
  return createRoute([[west, south], [west, north], [east, north], [east, south]]);
}

const [cityRoute, cityRouteRev] = createTwoWayRoutes([[-120, -168], [120, -168], [120, 72], [-120, 72]]);
const [southRoute, southRouteRev] = createTwoWayRoutes([[-120, -552], [120, -552], [120, -216], [-120, -216]]);

southRoute.graded = southRouteRev.graded = true;

function wrapDistance(d, total) {
  let rem = d % total;
  if (rem < 0) rem += total;
  return rem;
}

function findSegmentIndex(route, dist) {
  const { count, cumLen } = route;
  if (count <= 6) {
    for (let i = count - 1; i >= 0; i--) {
      if (dist >= cumLen[i]) return i;
    }
    return 0;
  }
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cumLen[mid] <= dist) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function routePointInto(route, distance, out) {
  const { totalLength, segX, segZ, segDx, segDz, invLen, cumLen, segYaw } = route;
  const dist = wrapDistance(distance, totalLength);
  const idx = findSegmentIndex(route, dist);
  const t = (dist - cumLen[idx]) * invLen[idx];
  out.x = segX[idx] + segDx[idx] * t;
  out.z = segZ[idx] + segDz[idx] * t;
  out.yaw = segYaw[idx];
  out.segIdx = idx;
  return out;
}

function routePoint(route, distance) {
  const out = { x: 0, z: 0, yaw: 0 };
  routePointInto(route, distance, out);
  return out;
}

function projectOntoRouteInto(route, x, z, hintSeg, yaw, out) {
  const { count, segX, segZ, segDx, segDz, segLen, invLenSq, cumLen, segFx, segFz } = route;
  let bestIdx = 0;
  let bestProg = 0;
  let bestD2 = Infinity;

  if (hintSeg >= 0 && hintSeg < count) {
    for (let o = -1; o <= 1; o++) {
      const i = (hintSeg + o + count) % count;
      const dx = segDx[i], dz = segDz[i];
      let t = ((x - segX[i]) * dx + (z - segZ[i]) * dz) * invLenSq[i];
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      const ex = x - (segX[i] + dx * t);
      const ez = z - (segZ[i] + dz * t);
      const d2 = ex * ex + ez * ez;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
        bestProg = cumLen[i] + segLen[i] * t;
      }
    }
    if (bestD2 <= 324) {
      out.segIdx = bestIdx;
      out.progress = bestProg;
      out.distSq = bestD2;
      return out;
    }
  }

  // Full-loop fallback prefers segments aligned with current yaw so tight two-way loops never flip lanes
  const useHeading = Number.isFinite(yaw);
  const fx = useHeading ? Math.sin(yaw) : 0;
  const fz = useHeading ? Math.cos(yaw) : 0;
  let bestScore = Infinity;
  for (let i = 0; i < count; i++) {
    const dx = segDx[i], dz = segDz[i];
    let t = ((x - segX[i]) * dx + (z - segZ[i]) * dz) * invLenSq[i];
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    const ex = x - (segX[i] + dx * t);
    const ez = z - (segZ[i] + dz * t);
    const d2 = ex * ex + ez * ez;
    const penalty = (useHeading && (fx * segFx[i] + fz * segFz[i]) < 0) ? 120 : 0;
    const score = d2 + penalty;
    if (score < bestScore) {
      bestScore = score;
      bestD2 = d2;
      bestIdx = i;
      bestProg = cumLen[i] + segLen[i] * t;
    }
  }
  out.segIdx = bestIdx;
  out.progress = bestProg;
  out.distSq = bestD2;
  return out;
}

function makeAutoGlassMaterial() {
  return trafficGlassMaterial();
}

function applyRealVehicleGlass(vehicle) {
  vehicle.windowMaterial = trafficGlassMaterial();
}

let _taxiAssets = null;
function getTaxiAssets() {
  if (!_taxiAssets) {
    _taxiAssets = {
      trimMat: new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.35 }),
      mirrorGlass: new THREE.MeshStandardMaterial({ color: 0xbae6fd, metalness: 0.95, roughness: 0.05 }),
      glowMat: new THREE.MeshBasicMaterial({ color: 0xfef08a }),
      signBaseGeo: new THREE.BoxGeometry(0.76, 0.22, 0.32),
      signGlowGeo: new THREE.BoxGeometry(0.68, 0.15, 0.34),
      housingGeo: new THREE.BoxGeometry(0.22, 0.13, 0.16),
      lensGeo: new THREE.BoxGeometry(0.18, 0.10, 0.02)
    };
  }
  return _taxiAssets;
}

function freezeStaticMesh(mesh) {
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

function decorateTaxi(vehicle) {
  applyRealVehicleGlass(vehicle);
  const a = getTaxiAssets();

  const signBase = new THREE.Mesh(a.signBaseGeo, a.trimMat);
  signBase.position.set(0, vehicle.model === 'traffic' ? 1.53 : 1.46, -0.05);
  freezeStaticMesh(signBase);

  const signGlow = new THREE.Mesh(a.signGlowGeo, a.glowMat);
  freezeStaticMesh(signGlow);
  signBase.add(signGlow);
  vehicle.root.add(signBase);
  if (vehicle.model === 'traffic') return; // Mirrors are part of the doors.

  for (const sx of [-1, 1]) {
    const housing = new THREE.Mesh(a.housingGeo, a.trimMat);
    housing.position.set(sx * 1.04, 0.96, 0.56);
    freezeStaticMesh(housing);

    const lens = new THREE.Mesh(a.lensGeo, a.mirrorGlass);
    lens.position.set(0, 0, -0.08);
    freezeStaticMesh(lens);
    housing.add(lens);
    vehicle.root.add(housing);
  }
}

let _busAssets = null;
function getBusAssets() {
  if (!_busAssets) {
    _busAssets = {
      shellMat: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.32, metalness: 0.2 }),
      pillarMat: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.5 }),
      stripeMat: new THREE.MeshStandardMaterial({
        color: 0x0284c7,
        emissive: 0x0369a1,
        emissiveIntensity: 0.35,
        roughness: 0.35
      }),
      seatMat: new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.85 }),
      poleMat: new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.9, roughness: 0.2 }),
      ceilingGlowMat: new THREE.MeshBasicMaterial({ color: 0xfff7d6 }),
      destGlowMat: new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
      geos: new Map()
    };
  }
  return _busAssets;
}

function getSharedBoxGeo(assets, w, h, d) {
  const key = w.toFixed(3) + ',' + h.toFixed(3) + ',' + d.toFixed(3);
  let geo = assets.geos.get(key);
  if (!geo) {
    geo = new THREE.BoxGeometry(w, h, d);
    assets.geos.set(key, geo);
  }
  return geo;
}

function decorateShuttleBus(vehicle) {
  applyRealVehicleGlass(vehicle);
  const assets = getBusAssets();
  const { shellMat, pillarMat, stripeMat, seatMat, poleMat, ceilingGlowMat } = assets;
  const glassMat = trafficGlassMaterial();

  const busGroup = new THREE.Group();
  busGroup.name = 'lax_shuttle_coach';
  freezeStaticMesh(busGroup);
  vehicle.root.add(busGroup);

  const addPart = (w, h, d, x, y, z, mat, opts = {}) => {
    const mesh = new THREE.Mesh(getSharedBoxGeo(assets, w, h, d), mat);
    mesh.position.set(x, y, z);
    if (opts.rx) mesh.rotation.x = opts.rx;
    if (opts.cast) mesh.castShadow = true;
    if (opts.order) mesh.renderOrder = opts.order;
    freezeStaticMesh(mesh);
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
  addPart(1.44, 0.14, 0.12, 0, HEAD_Y + 0.11, Z_FRONT + 0.03, assets.destGlowMat);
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
  const headTop = isBus ? 2.05 : isTruck ? 2.55 : vehicle.model === 'traffic' ? 1.31 : 1.42;
  const driverScale = isBus ? 0.72 : isTruck ? 0.78 : 0.52;

  const HEAD_H = 1.62;
  driverMesh.scale.setScalar(driverScale);
  driverMesh.rotation.y = Math.PI;
  driverMesh.position.set(seat.x, headTop - HEAD_H * driverScale, seat.z);
  driverMesh.userData.armL.rotation.x = 0.95;
  driverMesh.userData.armR.rotation.x = 0.95;

  driverMesh.updateMatrixWorld(true);
  _driverBox.setFromObject(driverMesh);
  _driverBox.getBoundingSphere(_driverSphere);
  driverMesh.userData.boundingSphere = _driverSphere.clone();

  const parent = vehicle.chassis || vehicle.root;
  parent.add(driverMesh);
  driverMesh.visible = true;
  return driverMesh;
}

export function resetTrafficDriver(vehicle, driver) {
  const index = ejectedDrivers.indexOf(driver);
  if (index !== -1) ejectedDrivers.splice(index, 1);
  driver.ejected = false;
  vehicle.driver = driver;
  seatTrafficDriver(vehicle, driver.mesh);
}

function attachTrafficDriver(vehicle, route, progress, speed, driverId, colorIndex) {
  applyRealVehicleGlass(vehicle);
  vehicle.isTraffic = true;
  vehicle.trafficRoute = route;
  if (route.elevated || route.graded) {
    vehicle.y = trafficRoadHeight(vehicle);
    vehicle.root.position.y = vehicle.y;
  }
  vehicle.trafficProgress = progress;
  speed *= speed >= 17 ? 1.36 : 1.17;
  vehicle.trafficSpeed = speed;
  vehicle.speed = speed;
  vehicle._probePhase = (driverId % 10) / 10;
  vehicle._probeTimer = vehicle._probePhase * TRAFFIC_OBSTACLE_INTERVAL;
  vehicle._segIdx = findSegmentIndex(route, wrapDistance(progress, route.totalLength));
  vehicle._blocked = false;
  vehicle._blockReason = null;
  vehicle._blockTimer = 0;
  vehicle._hornCooldown = 0;
  vehicle._stuckTimer = 0;
  vehicle._passWaitTimer = 0;
  vehicle._reverseTimer = 0;
  vehicle._reverseSteer = 0;
  vehicle._laneShift = 0;
  vehicle._laneShiftTarget = 0;
  vehicle._passHoldTimer = 0;
  vehicle._leadSpeed = speed;
  vehicle._leadDist = Infinity;
  vehicle._oncoming = false;
  vehicle._vehicleIdx = -1;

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
  { name: 'GRAND AVENUE', n: 12, speed: 12, twoWay: true, graded: true, pts: [[-516, 24], [-72, 24], [-72, -168], [-516, -168]] },
  { name: 'WEST MARKET', n: 14, speed: 12, twoWay: true, graded: true, pts: [[-600, -120], [-252, -120], [-252, -504], [-600, -504]] },
  { name: 'EASTGATE',      n: 14, speed: 13.0, twoWay: true,  pts: [[212, -122], [464, -122], [464, -542], [212, -542]] },
  { name: 'EASTGATE CENTRAL', n: 10, speed: 11.5, twoWay: true, pts: [[296, -206], [380, -206], [380, -458], [296, -458]] },
  { name: 'EASTGATE CROSS TOWN', n: 8, speed: 12.0, twoWay: true, pts: [[212, -290], [464, -290], [464, -374], [212, -374]] },
  { name: 'SUNNYVALE LOCAL', graded: true, n: 10, speed: 10.8, twoWay: true, pts: [[-72, -216], [72, -216], [72, -504], [-72, -504]] },
  { name: 'CITY LOCAL', n: 8, speed: 11.0, twoWay: true, pts: [[-72, -120], [72, -120], [72, 24], [-72, 24]] },
  { name: 'WEST LOS AURA', n: 6, speed: 12.5, twoWay: true,  pts: [[-338, 424], [-234, 424], [-234, 744], [-338, 744]] },
  { name: 'PALM HEIGHTS', n: 8, speed: 11.5, twoWay: true, laneOffset: 4.3, graded: true,
    pts: [[-626, 744], [-338, 744], [-338, 1006], [-626, 1006]] },
  { name: 'PORT',          n: 8, speed: 13.2, twoWay: true,  pts: [[506, 438], [758, 438], [758, 858], [506, 858]] },
  { name: 'NORTH LA W',    n: 6, speed: 12.2, twoWay: true,  pts: [[-312, 838], [-60, 838], [-60, 1006], [-312, 1006]] },
  { name: 'NORTH LA E',    n: 6, speed: 12.2, twoWay: true,  pts: [[188, 838], [440, 838], [440, 1006], [188, 1006]] },
  { name: 'ROUTE 40',      n: 6, speed: 22.0, twoWay: false, pts: [[360, 43], [430, 45], [520, 53], [610, 61], [700, 81], [760, 93], [830, 79], [900, 53], [900, 47], [830, 73], [760, 87], [700, 75], [610, 55], [520, 47], [430, 39], [360, 37]] },
  { name: 'DUSTBOWL',      n: 3, speed: 18.5, twoWay: false, pts: [[444, -100], [520, -112], [590, -164], [630, -224], [645, -290], [690, -350], [720, -430], [706, -520], [712, -520], [726, -430], [696, -350], [651, -290], [636, -230], [596, -170], [526, -122], [444, -92]] },
  { name: 'TOKYO S',       n: 12, speed: 13.2, twoWay: true,  pts: [[2190, 806], [2490, 806], [2490, 986], [2190, 986]] },
  { name: 'TOKYO N',       n: 14, speed: 13.2, twoWay: true,  pts: [[2190, 294], [2490, 294], [2490, 474], [2190, 474]] },
  { name: 'GINZA', n: 6, speed: 10.2, twoWay:true, pts:[[2250,354],[2430,354],[2430,414],[2250,414]] },
  { name: 'AKARI LOCAL', n: 6, speed: 10.8, twoWay:true, pts:[[2250,866],[2430,866],[2430,926],[2250,926]] },
  { name: 'TOKYO CORE',    n: 6, speed: 12.4, twoWay: true,  pts: [[2190, 490], [2490, 490], [2490, 790], [2190, 790]] }
];

function* extraRegionTraffic() {
  const paint = [[0x2563eb, 0xe2e8f0], [0x16a34a, 0xf8fafc], [0x7c3aed, 0xfacc15], [0x334155, 0x38bdf8], [0xb91c1c, 0xf8fafc], [0xf59e0b, 0x111827]];
  let id = 900, k = 0;
  const mountain = mountainTrafficRoute();
  mountain.elevated = true;
  for (let i = 0; i < 8; i++) {
    const progress = mountain.totalLength * (i + .5) / 8;
    const { x, z, yaw } = routePoint(mountain, progress);
    const [bodyHex, accentHex] = paint[i % paint.length];
    const vehicle = buildTrafficCar({ name: `MOUNTAIN TRAFFIC ${i + 1}`, bodyHex, accentHex, x, z, yaw });
    attachTrafficDriver(vehicle, mountain, progress, 9 + i % 3, id++, i);
    trafficCars.push(vehicle);
    yield;
  }
  for (const R of EXTRA_ROUTES) {
    const points = ['ROUTE 40','DUSTBOWL'].includes(R.name)
      ? R.pts.map(([x,z])=>[x+REDROCK.dx,z+REDROCK.dz]) : ['WEST LOS AURA','PALM HEIGHTS','PORT','NORTH LA W','NORTH LA E'].includes(R.name) ? R.pts.map(([x,z])=>[x,z+LOS_AURA_DZ]) : R.pts;
    const routes = R.twoWay ? createTwoWayRoutes(points, R.laneOffset) : [createRoute(points)];
    if (R.graded) for (const route of routes) route.graded = true;
    for (let i = 0; i < R.n; i++) {
      const route = routes[i % routes.length];
      const laneSlot = Math.floor(i / routes.length);
      const laneCount = Math.ceil(R.n / routes.length);
      const progress = 30 + (route.totalLength / Math.max(1, laneCount)) * laneSlot;
      const point = routePoint(route, progress);
      const c = paint[(k + i) % paint.length];
      const vehicle = buildTrafficCar({ name: `${R.name} TRAFFIC ${i + 1}`, bodyHex: c[0], accentHex: c[1], x: point.x, z: point.z, yaw: point.yaw });
      attachTrafficDriver(vehicle, route, progress, R.speed + (i % 3) * 1.1, id++, k + i);
      trafficCars.push(vehicle);
      yield;
    }
    k++;
  }
}

// Added after all other vehicles so their positions in the vehicle list don't change.
function* montTraffic() {
  const paint = [[0x2563eb, 0xe2e8f0], [0xb91c1c, 0xf8fafc], [0x334155, 0x38bdf8], [0xe2e8f0, 0x111827], [0x16a34a, 0xf8fafc]];
  let n = 0;
  for (const points of MONT_TRAFFIC) {
    const routes = createTwoWayRoutes(points, 2.1);
    for (const route of routes) route.graded = true;
    for (let i = 0; i < 4; i++, n++) {
      const route = routes[i % 2];
      const progress = route.totalLength * (Math.floor(i / 2) + .25 + (i % 2) * .25) / 2;
      const { x, z, yaw } = routePoint(route, progress);
      const [bodyHex, accentHex] = paint[n % paint.length];
      const vehicle = buildTrafficCar({ name: `MONT' AURA TRAFFIC ${n + 1}`, bodyHex, accentHex, x, z, yaw });
      attachTrafficDriver(vehicle, route, progress, 10 + n % 3, 800 + n, n);
      trafficCars.push(vehicle);
      yield;
    }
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
    const vehicle = buildTrafficCar({
      name: `SUNNYVALE TRAFFIC ${index + 1}`,
      bodyHex: paint[index % paint.length][0], accentHex: paint[index % paint.length][1],
      x: point.x, z: point.z, yaw: point.yaw
    });
    attachTrafficDriver(vehicle, laneRoute, laneProg, 13.0 + (index % 3) * 1.4, 700 + index, index);
    vehicle.driver.name = `SUNNYVALE DRIVER ${index + 1}`;
    trafficCars.push(vehicle);
  });

  [48, 160, 272, 384, 496, 608].forEach((progress, index) => {
    const laneRoute = index % 2 === 0 ? southRoute : southRouteRev;
    const laneProg = (progress * 1.15) % laneRoute.totalLength;
    const point = routePoint(laneRoute, laneProg);
    const vehicle = buildTrafficCar({
      name: `SUNNYVALE SOUTH TRAFFIC ${index + 1}`,
      bodyHex: paint[(index + 2) % paint.length][0],
      accentHex: paint[(index + 2) % paint.length][1],
      x: point.x, z: point.z, yaw: point.yaw
    });
    attachTrafficDriver(vehicle, laneRoute, laneProg, 12.5 + (index % 3) * 1.3, 720 + index, index + 2);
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
    const vehicle = buildTrafficCar({
      name: `PARKED RESIDENCE ${index + 1}`,
      bodyHex: parkedColors[index % parkedColors.length],
      accentHex: 0xe2e8f0,
      x: bx + 10, z: bz + 15, yaw: 0
    });
    applyRealVehicleGlass(vehicle);
    vehicle.isTraffic = false;
    vehicle.speed = 0;
    trafficCars.push(vehicle);
  });

  const laxRec = getPlacement('lax/terminal');
  const tx = laxRec?.row?.at?.[0] ?? 248;
  const tz = laxRec?.row?.at?.[1] ?? (565 + LOS_AURA_DZ);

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
    { type: 'bus',  name: 'LAX SHUTTLE BUS 1', route: laxDeparturesRoute, progress: 40,  speed: 11.0, driverId: 710 },
    { type: 'bus',  name: 'LAX SHUTTLE BUS 2', route: laxDeparturesRoute, progress: 410, speed: 10.8, driverId: 711 },
    { type: 'taxi', name: 'LAX CAB 101',       route: laxDeparturesRoute, progress: 220, speed: 14.5, driverId: 712 },
    { type: 'taxi', name: 'LAX CAB 204',       route: laxArrivalsRoute,   progress: 90,  speed: 14.0, driverId: 713 },
    { type: 'bus',  name: 'LAX TERMINAL LINK', route: laxArrivalsRoute,   progress: 390, speed: 10.6, driverId: 714 }
  ];

  airportFleet.forEach((spec, i) => {
    const isBus = spec.type === 'bus';
    const point = routePoint(spec.route, spec.progress);
    const vehicle = buildTrafficCar({
      name: spec.name, isBus,
      bodyHex: isBus ? 0xf8fafc : 0xfacc15,
      accentHex: isBus ? 0x0284c7 : 0x111827,
      x: point.x,
      z: point.z,
      yaw: point.yaw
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
    vehicle._probeTimer = vehicle._probePhase * TRAFFIC_OBSTACLE_INTERVAL;
    vehicle._segIdx = findSegmentIndex(spec.route, wrapDistance(spec.progress, spec.route.totalLength));
    vehicle._blocked = false;
    vehicle._blockReason = null;
    vehicle._blockTimer = 0;
    vehicle._hornCooldown = 0;
    vehicle._stuckTimer = 0;
    vehicle._passWaitTimer = 0;
    vehicle._reverseTimer = 0;
    vehicle._reverseSteer = 0;
    vehicle._laneShift = 0;
    vehicle._laneShiftTarget = 0;
    vehicle._passHoldTimer = 0;
    vehicle._leadSpeed = spec.speed;
    vehicle._leadDist = Infinity;
    vehicle._oncoming = false;
    vehicle._vehicleIdx = -1;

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

  const [dtRoute, dtRouteRev] = createTwoWayRoutes([[-108, 468], [124, 468], [124, 660], [-108, 660]].map(([x,z])=>[x,z+LOS_AURA_DZ]));
  [40, 140, 240, 340, 440, 540].forEach((progress, index) => {
    const laneRoute = index % 2 === 0 ? dtRoute : dtRouteRev;
    const laneProg = progress % laneRoute.totalLength;
    const point = routePoint(laneRoute, laneProg);
    const vehicle = buildTrafficCar({
      name: `DOWNTOWN TRAFFIC ${index + 1}`,
      bodyHex: streamColors[index % streamColors.length][0],
      accentHex: streamColors[index % streamColors.length][1],
      x: point.x, z: point.z, yaw: point.yaw
    });
    attachTrafficDriver(vehicle, laneRoute, laneProg, 13.5 + (index % 3) * 1.2, 760 + index, index);
    trafficCars.push(vehicle);
  });

  for (const _ of extraRegionTraffic()) { /* synchronous build */ }

  const fwyRoute = freewayTrafficRoute();
  fwyRoute.elevated = true;
  [60, 220, 380, 540, 700, 860].forEach((progress, index) => {
    const point = routePoint(fwyRoute, progress);
    const vehicle = buildTrafficCar({
      name: `I-88 TRAFFIC ${index + 1}`,
      bodyHex: streamColors[(index + 2) % streamColors.length][0],
      accentHex: streamColors[(index + 2) % streamColors.length][1],
      x: point.x, z: point.z, yaw: point.yaw
    });
    attachTrafficDriver(vehicle, fwyRoute, progress, 22.0 + (index % 3) * 2.0, 780 + index, index + 2);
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
  attachTrafficDriver(semiTruck, fwyRoute, 300, 17.5, 790, 0);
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
  attachTrafficDriver(svSemi, cityRouteRev, 200, 12.8, 792, 1);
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
  attachTrafficDriver(svSouthSemi, southRouteRev, 320, 12.2, 793, 2);
  trafficCars.push(svSouthSemi);

  const parkedSemi = buildVehicle({
    type: 'semi', name: 'LAX FREIGHT TRACTOR',
    bodyHex: 0x1e3a8a, accentHex: 0xf8fafc, x: 470, z: 664 + LOS_AURA_DZ, yaw: Math.PI
  });
  const parkedTrailer = buildVehicle({
    type: 'trailer', name: 'LAX CARGO TRAILER',
    bodyHex: 0xf8fafc, accentHex: 0xb91c1c, x: 470, z: 664 + LOS_AURA_DZ, yaw: Math.PI
  });
  coupleTrailerToTruck(parkedSemi, parkedTrailer, 0);
  parkedSemi.isTraffic = false;
  parkedTrailer.isTraffic = false;
  trafficCars.push(parkedSemi, parkedTrailer);
  for (const _ of montTraffic()) { /* synchronous build */ }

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
    const vehicle = buildTrafficCar({
      name: `SUNNYVALE TRAFFIC ${index + 1}`,
      bodyHex: paint[index % paint.length][0], accentHex: paint[index % paint.length][1],
      x: point.x, z: point.z, yaw: point.yaw
    });
    attachTrafficDriver(vehicle, laneRoute, laneProg, 13.0 + (index % 3) * 1.4, 700 + index, index);
    vehicle.driver.name = `SUNNYVALE DRIVER ${index + 1}`;
    trafficCars.push(vehicle);
  });
  if (onProgress) await onProgress(1, 5);
  await yieldFrame();

  await buildEach([48, 160, 272, 384, 496, 608], (progress, index) => {
    const laneRoute = index % 2 === 0 ? southRoute : southRouteRev;
    const laneProg = (progress * 1.15) % laneRoute.totalLength;
    const point = routePoint(laneRoute, laneProg);
    const vehicle = buildTrafficCar({
      name: `SUNNYVALE SOUTH TRAFFIC ${index + 1}`,
      bodyHex: paint[(index + 2) % paint.length][0],
      accentHex: paint[(index + 2) % paint.length][1],
      x: point.x, z: point.z, yaw: point.yaw
    });
    attachTrafficDriver(vehicle, laneRoute, laneProg, 12.5 + (index % 3) * 1.3, 720 + index, index + 2);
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
    const vehicle = buildTrafficCar({
      name: `PARKED RESIDENCE ${index + 1}`,
      bodyHex: parkedColors[index % parkedColors.length],
      accentHex: 0xe2e8f0,
      x: bx + 10, z: bz + 15, yaw: 0
    });
    applyRealVehicleGlass(vehicle);
    vehicle.isTraffic = false;
    vehicle.speed = 0;
    trafficCars.push(vehicle);
  });
  if (onProgress) await onProgress(3, 5);
  await yieldFrame();

  const laxRec = getPlacement('lax/terminal');
  const tx = laxRec?.row?.at?.[0] ?? 248;
  const tz = laxRec?.row?.at?.[1] ?? (565 + LOS_AURA_DZ);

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
    { type: 'bus',  name: 'LAX SHUTTLE BUS 1', route: laxDeparturesRoute, progress: 40,  speed: 11.0, driverId: 710 },
    { type: 'bus',  name: 'LAX SHUTTLE BUS 2', route: laxDeparturesRoute, progress: 410, speed: 10.8, driverId: 711 },
    { type: 'taxi', name: 'LAX CAB 101',       route: laxDeparturesRoute, progress: 220, speed: 14.5, driverId: 712 },
    { type: 'taxi', name: 'LAX CAB 204',       route: laxArrivalsRoute,   progress: 90,  speed: 14.0, driverId: 713 },
    { type: 'bus',  name: 'LAX TERMINAL LINK', route: laxArrivalsRoute,   progress: 390, speed: 10.6, driverId: 714 }
  ];

  await buildEach(airportFleet, (spec, i) => {
    const isBus = spec.type === 'bus';
    const point = routePoint(spec.route, spec.progress);
    const vehicle = buildTrafficCar({
      name: spec.name, isBus,
      bodyHex: isBus ? 0xf8fafc : 0xfacc15,
      accentHex: isBus ? 0x0284c7 : 0x111827,
      x: point.x,
      z: point.z,
      yaw: point.yaw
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
    vehicle._probeTimer = vehicle._probePhase * TRAFFIC_OBSTACLE_INTERVAL;
    vehicle._segIdx = findSegmentIndex(spec.route, wrapDistance(spec.progress, spec.route.totalLength));
    vehicle._blocked = false;
    vehicle._blockReason = null;
    vehicle._blockTimer = 0;
    vehicle._hornCooldown = 0;
    vehicle._stuckTimer = 0;
    vehicle._passWaitTimer = 0;
    vehicle._reverseTimer = 0;
    vehicle._reverseSteer = 0;
    vehicle._laneShift = 0;
    vehicle._laneShiftTarget = 0;
    vehicle._passHoldTimer = 0;
    vehicle._leadSpeed = spec.speed;
    vehicle._leadDist = Infinity;
    vehicle._oncoming = false;
    vehicle._vehicleIdx = -1;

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

  const [dtRoute, dtRouteRev] = createTwoWayRoutes([[-108, 468], [124, 468], [124, 660], [-108, 660]].map(([x,z])=>[x,z+LOS_AURA_DZ]));
  await buildEach([40, 140, 240, 340, 440, 540], (progress, index) => {
    const laneRoute = index % 2 === 0 ? dtRoute : dtRouteRev;
    const laneProg = progress % laneRoute.totalLength;
    const point = routePoint(laneRoute, laneProg);
    const vehicle = buildTrafficCar({
      name: `DOWNTOWN TRAFFIC ${index + 1}`,
      bodyHex: streamColors[index % streamColors.length][0],
      accentHex: streamColors[index % streamColors.length][1],
      x: point.x, z: point.z, yaw: point.yaw
    });
    attachTrafficDriver(vehicle, laneRoute, laneProg, 13.5 + (index % 3) * 1.2, 760 + index, index);
    trafficCars.push(vehicle);
  });

  for (const _ of extraRegionTraffic()) await slice();

  const fwyRoute = freewayTrafficRoute();
  fwyRoute.elevated = true;
  await buildEach([60, 220, 380, 540, 700, 860], (progress, index) => {
    const point = routePoint(fwyRoute, progress);
    const vehicle = buildTrafficCar({
      name: `I-88 TRAFFIC ${index + 1}`,
      bodyHex: streamColors[(index + 2) % streamColors.length][0],
      accentHex: streamColors[(index + 2) % streamColors.length][1],
      x: point.x, z: point.z, yaw: point.yaw
    });
    attachTrafficDriver(vehicle, fwyRoute, progress, 22.0 + (index % 3) * 2.0, 780 + index, index + 2);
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
  attachTrafficDriver(semiTruck, fwyRoute, 300, 17.5, 790, 0);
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
  attachTrafficDriver(svSemi, cityRouteRev, 200, 12.8, 792, 1);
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
  attachTrafficDriver(svSouthSemi, southRouteRev, 320, 12.2, 793, 2);
  trafficCars.push(svSouthSemi);
  await slice();

  const parkedSemi = buildVehicle({
    type: 'semi', name: 'LAX FREIGHT TRACTOR',
    bodyHex: 0x1e3a8a, accentHex: 0xf8fafc, x: 470, z: 664 + LOS_AURA_DZ, yaw: Math.PI
  });
  const parkedTrailer = buildVehicle({
    type: 'trailer', name: 'LAX CARGO TRAILER',
    bodyHex: 0xf8fafc, accentHex: 0xb91c1c, x: 470, z: 664 + LOS_AURA_DZ, yaw: Math.PI
  });
  coupleTrailerToTruck(parkedSemi, parkedTrailer, 0);
  parkedSemi.isTraffic = false;
  parkedTrailer.isTraffic = false;
  trafficCars.push(parkedSemi, parkedTrailer);
  for (const _ of montTraffic()) await slice();

  if (onProgress) await onProgress(5, 5);
  await yieldFrame();

  return trafficCars;
}

function ejectTrafficDriver(vehicle, anim) {
  const driver = vehicle.driver;
  if (!driver) return;

  scene.attach(driver.mesh);
  driver.mesh.visible = true;
  vehicle.driver = null;
  vehicle.isTraffic = false;
  vehicle.speed = 0;
  vehicle.velX = 0;
  vehicle.velZ = 0;

  const landing = new THREE.Vector3();
  const width = bodyHalfWidth(vehicle);
  const doorZ = anim ? vehicle.root.worldToLocal(anim.outsidePos.clone()).z : 0;
  for (const along of [0.65, -0.85, 1.35, -1.65]) {
    vehicle.root.localToWorld(landing.set(-(width + 1.08) / vehicle.carScale, 0, doorZ + along));
    landing.y = computeSupportFloor(landing.x, landing.z, vehicle.y + 1.2, player.radius) + 0.02;
    if (!collidesHorizontally(landing.x, landing.z, landing.y + 0.2, 1.7, 0.35)) break;
  }
  const pull = startDriverPull(vehicle, driver.mesh, landing, () => {
    if (driver.onLand) {
      driver.onLand(driver.mesh);
      return;
    }
    driver.timer = 8;
    driver.ejected = true;
    driver.vehicle = vehicle;
    setFaceMood(driver.mesh.userData.face, 'angry', false);
    ejectedDrivers.push(driver);
    if (anim) pushFeed('YOU PULLED THE DRIVER OUT — TAKE THE VEHICLE!', 'border-l-rose-400');
  });
  if (anim) return pull;
  pull.finish();
}

hooks.onVehicleEnter = ejectTrafficDriver;

function wrapYawDiff(a) {
  let d = a % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function getCornerSpeedCap(vehicle, route, baseSpeed) {
  const { count, segLen, segYaw, cumLen, totalLength } = route;
  const isHeavy = Boolean(vehicle.isSemiTruck || vehicle.isBus);
  const latAccel = isHeavy ? 7.2 : 11.0;
  const comfortBrake = isHeavy ? 10.5 : 15.0;
  const minTurnSpd = isHeavy ? 4.6 : 5.5;
  const curSpd = Math.max(4.0, Math.abs(vehicle.speed || baseSpeed || 6));
  const lookDist = Math.min(58.0, Math.max(14.0, (curSpd * curSpd) / (2 * comfortBrake) + 12.0));

  const prog = wrapDistance(vehicle.trafficProgress || 0, totalLength);
  let idx = vehicle._segIdx;
  if (idx === undefined || idx < 0 || idx >= count) {
    idx = findSegmentIndex(route, prog);
    vehicle._segIdx = idx;
  }

  let localOffset = prog - cumLen[idx];
  if (localOffset < 0) localOffset = 0;
  let distAhead = Math.max(0, segLen[idx] - localOffset);
  let cap = baseSpeed;

  let cur = idx;
  for (let step = 0; step < 6 && distAhead < lookDist; step++) {
    const next = (cur + 1) % count;
    const turnAngle = Math.abs(wrapYawDiff(segYaw[next] - segYaw[cur]));
    if (turnAngle > 0.08) {
      const span = Math.min(segLen[cur], segLen[next]);
      const radius = Math.max(3.5, Math.min(12.0, span * 0.5) / turnAngle);
      const vTurn = Math.max(minTurnSpd, Math.sqrt(latAccel * radius));
      const vSafe = Math.sqrt(vTurn * vTurn + 2 * comfortBrake * Math.max(0, distAhead - 5));
      if (vSafe < cap) cap = vSafe;
    }
    distAhead += segLen[next];
    cur = next;
  }
  return cap;
}

function isStaticBoxBlocked(px, pz, baseY, r) {
  const boxes = querySolidBoxes(px - r, px + r, pz - r, pz + r);
  const topY = baseY + TRAFFIC_PROBE_HEIGHT;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (b.minX >= px + r || b.maxX <= px - r || b.minZ >= pz + r || b.maxZ <= pz - r) continue;
    if (b.minY >= topY || b.maxY <= baseY) continue;
    let surfaceY = b.maxY;
    if (b.ramp && b.heightAt) surfaceY = b.heightAt(px, pz);
    if (surfaceY <= baseY + 0.65) continue;
    return true;
  }
  return false;
}

function findStaticCorridorHit(x0, z0, fx, fz, startD, endD, stepD, baseY, r) {
  const xStart = x0 + fx * startD;
  const zStart = z0 + fz * startD;
  const xEnd = x0 + fx * endD;
  const zEnd = z0 + fz * endD;
  const boxes = querySolidBoxes(
    Math.min(xStart, xEnd) - r,
    Math.max(xStart, xEnd) + r,
    Math.min(zStart, zEnd) - r,
    Math.max(zStart, zEnd) + r
  );
  const bLen = boxes.length;
  if (bLen === 0) return Infinity;

  const topY = baseY + TRAFFIC_PROBE_HEIGHT;
  for (let d = startD; d <= endD; d += stepD) {
    const px = x0 + fx * d;
    const pz = z0 + fz * d;
    const pMinX = px - r, pMaxX = px + r;
    const pMinZ = pz - r, pMaxZ = pz + r;
    for (let i = 0; i < bLen; i++) {
      const b = boxes[i];
      if (b.minX >= pMaxX || b.maxX <= pMinX || b.minZ >= pMaxZ || b.maxZ <= pMinZ) continue;
      if (b.minY >= topY || b.maxY <= baseY) continue;
      let surfaceY = b.maxY;
      if (b.ramp && b.heightAt) surfaceY = b.heightAt(px, pz);
      if (surfaceY <= baseY + 0.65) continue;
      return d;
    }
  }
  return Infinity;
}

function senseSideClear(vehicle, sideOffset) {
  const fx = vehicle._fx ?? Math.sin(vehicle.yaw);
  const fz = vehicle._fz ?? Math.cos(vehicle.yaw);
  const rx = -fz, rz = fx;
  const vy = vehicle.y || 0;
  const baseY = (Number.isFinite(vehicle.y) ? vehicle.y : 0.2) + 0.45;
  const dim = vehicle._dim || getVehicleDimensions(vehicle);
  const spd = Math.max(0, vehicle.speed || 0);
  const lookAhead = dim.frontOffset + 12.0 + spd * 0.55;

  const ox = vehicle.x + rx * sideOffset;
  const oz = vehicle.z + rz * sideOffset;
  if (findStaticCorridorHit(ox, oz, fx, fz, -2.0, lookAhead, 3.2, baseY, TRAFFIC_PROBE_RADIUS) < Infinity) {
    return false;
  }

  const startX = ox - fx * 10.0;
  const startZ = oz - fz * 10.0;
  const endX = ox + fx * lookAhead;
  const endZ = oz + fz * lookAhead;
  const pad = dim.hx + 7.0;
  const minCx = Math.floor((Math.min(startX, endX) - pad) * GRID_INV_CELL);
  const maxCx = Math.floor((Math.max(startX, endX) + pad) * GRID_INV_CELL);
  const minCz = Math.floor((Math.min(startZ, endZ) - pad) * GRID_INV_CELL);
  const maxCz = Math.floor((Math.max(startZ, endZ) + pad) * GRID_INV_CELL);

  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      const cell = _vehGrid.get(gridKey(cx, cz));
      if (!cell) continue;
      for (let i = 0; i < cell.length; i++) {
        const other = cell[i];
        if (other === vehicle) continue;
        if (Math.abs((other.y || 0) - vy) > 2.5) continue;
        const dx = other.x - vehicle.x, dz = other.z - vehicle.z;
        const ahead = dx * fx + dz * fz;
        const lat = dx * rx + dz * rz;
        const otherDim = other._dim || getVehicleDimensions(other);
        if (Math.abs(lat - sideOffset) < dim.hx + otherDim.hx + 0.65) {
          if (ahead > -(dim.hz + otherDim.hz + 2.5) && ahead < lookAhead + otherDim.frontOffset + 3.0) {
            return false;
          }
        }
      }
    }
  }
  return true;
}

function senseRearClear(vehicle) {
  const fx = vehicle._fx ?? Math.sin(vehicle.yaw);
  const fz = vehicle._fz ?? Math.cos(vehicle.yaw);
  const rx = -fz, rz = fx;
  const vy = vehicle.y || 0;
  const dim = vehicle._dim || getVehicleDimensions(vehicle);
  const baseY = (Number.isFinite(vehicle.y) ? vehicle.y : 0.2) + 0.45;
  const rearDist = dim.hz + 2.2;
  if (isStaticBoxBlocked(vehicle.x - fx * rearDist, vehicle.z - fz * rearDist, baseY, TRAFFIC_PROBE_RADIUS)) {
    return false;
  }

  const rxPt = vehicle.x - fx * (rearDist + 3.0);
  const rzPt = vehicle.z - fz * (rearDist + 3.0);
  const pad = dim.hx + 6.5;
  const minCx = Math.floor((Math.min(vehicle.x, rxPt) - pad) * GRID_INV_CELL);
  const maxCx = Math.floor((Math.max(vehicle.x, rxPt) + pad) * GRID_INV_CELL);
  const minCz = Math.floor((Math.min(vehicle.z, rzPt) - pad) * GRID_INV_CELL);
  const maxCz = Math.floor((Math.max(vehicle.z, rzPt) + pad) * GRID_INV_CELL);

  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      const cell = _vehGrid.get(gridKey(cx, cz));
      if (!cell) continue;
      for (let i = 0; i < cell.length; i++) {
        const other = cell[i];
        if (other === vehicle) continue;
        if (Math.abs((other.y || 0) - vy) > 2.5) continue;
        const dx = other.x - vehicle.x, dz = other.z - vehicle.z;
        const behind = -(dx * fx + dz * fz);
        const lat = Math.abs(dx * rx + dz * rz);
        const otherDim = other._dim || getVehicleDimensions(other);
        if (behind > 0 && behind < dim.hz + otherDim.frontOffset + 3.2 && lat < dim.hx + 1.0) {
          return false;
        }
      }
    }
  }
  return true;
}

function senseTrafficAhead(vehicle, activePlayerCar) {
  const fx = vehicle._fx;
  const fz = vehicle._fz;
  const rx = -fz, rz = fx;
  const dim = vehicle._dim;
  const frontOffset = dim.frontOffset;
  const vy = vehicle.y || 0;
  const baseY = (Number.isFinite(vehicle.y) ? vehicle.y : 0.2) + 0.45;
  const spd = Math.max(0, vehicle.speed || 0);
  const isHeavy = Boolean(vehicle.isSemiTruck || vehicle.isBus);
  const brakeCap = isHeavy ? 15.0 : 22.0;
  const stopDist = (spd * spd) / (2 * brakeCap);
  const lookDist = frontOffset + Math.max(TRAFFIC_OBSTACLE_PROBE, stopDist + spd * 0.55 + 4.5);
  const crossRange = Math.max(22.0, Math.min(68.0, spd * 1.75 + 6.0));
  const staticMax = frontOffset + Math.max(10, stopDist + spd * 0.65 + 5);

  const best = _senseResult;
  best.blocked = false;
  best.reason = null;
  best.dist = Infinity;
  best.leadSpeed = Infinity;
  best.oncoming = false;

  const consider = (dist, leadSpeed, reason, oncoming) => {
    if (dist < best.dist) {
      best.blocked = true;
      best.reason = reason;
      best.dist = dist;
      best.leadSpeed = leadSpeed;
      best.oncoming = oncoming;
    }
  };

  // 1. Static world geometry ahead (single spatial query for entire corridor)
  const staticHit = findStaticCorridorHit(vehicle.x, vehicle.z, fx, fz, frontOffset + 0.8, staticMax, 1.8, baseY, TRAFFIC_PROBE_RADIUS);
  if (staticHit < Infinity) {
    consider(staticHit - frontOffset, 0, 'world', false);
  }

  // 2. Player on foot
  if (!activePlayerCar) {
    const pdx = player.x - vehicle.x, pdz = player.z - vehicle.z;
    const ahead = pdx * fx + pdz * fz;
    if (ahead > frontOffset * 0.6 && ahead < lookDist + 2.0 && Math.abs(player.y - vy) < 2.5) {
      if (Math.abs(pdx * rx + pdz * rz) < dim.hx + 1.0) {
        consider(Math.max(0, ahead - frontOffset), 0, 'player', false);
      }
    }
  }

  // 3. Nearby vehicles via spatial grid (same-route, parked/player, oncoming & cross-traffic)
  const queryRadius = Math.max(lookDist + 6.0, crossRange);
  const minCx = Math.floor((vehicle.x - queryRadius) * GRID_INV_CELL);
  const maxCx = Math.floor((vehicle.x + queryRadius) * GRID_INV_CELL);
  const minCz = Math.floor((vehicle.z - queryRadius) * GRID_INV_CELL);
  const maxCz = Math.floor((vehicle.z + queryRadius) * GRID_INV_CELL);
  const myRoute = vehicle.trafficRoute;

  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      const cell = _vehGrid.get(gridKey(cx, cz));
      if (!cell) continue;
      for (let i = 0; i < cell.length; i++) {
        const other = cell[i];
        if (other === vehicle) continue;
        if (Math.abs((other.y || 0) - vy) > 2.5) continue;

        const dx = other.x - vehicle.x, dz = other.z - vehicle.z;
        const ahead = dx * fx + dz * fz;
        const lat = dx * rx + dz * rz;
        const otherDim = other._dim;

        // 3a. Same-route traffic ahead (width-aware lateral corridor for semis/buses)
        if (other.isTraffic && other.trafficRoute === myRoute && fx * other._fx + fz * other._fz > 0.8) {
          if (ahead > 0.5 && ahead <= lookDist + 6.0) {
            const latClear = Math.max(TRAFFIC_LATERAL_CLEAR, dim.hx + otherDim.hx + 0.25);
            if (Math.abs(lat) < latClear) {
              const clearDist = ahead - frontOffset - otherDim.hz;
              if (clearDist < lookDist) {
                consider(Math.max(0, clearDist), Math.max(0, other.speed || 0), 'traffic', false);
              }
            }
          }
          continue;
        }

        const otherSpd = other._spd;
        const ofx = other._fx, ofz = other._fz;
        const headingDot = fx * ofx + fz * ofz;
        const reason = other === activePlayerCar ? 'player' : other.isTraffic ? 'traffic' : 'vehicle';

        // 3b. Direct lane corridor (in-lane obstacles & oncoming wrong-way drivers)
        if (ahead > 0.4 && ahead < lookDist + 6.0 && Math.abs(lat) < dim.hx + otherDim.hx + 0.35) {
          const clearDist = Math.max(0, ahead - frontOffset - otherDim.hz);
          const isOncoming = headingDot < -0.55 && otherSpd > 1.5;
          consider(clearDist, isOncoming ? 0 : (headingDot > 0.5 ? otherSpd : 0), reason, isOncoming);
          continue;
        }

        // 3c. Intersection cross-traffic conflict prediction (scaled for higher speeds)
        if (Math.abs(headingDot) < 0.45 && otherSpd > 1.2 && ahead > -2.0 && ahead < crossRange && Math.abs(lat) < crossRange) {
          const denom = fx * ofz - fz * ofx;
          if (Math.abs(denom) > 0.25) {
            const tSelf = (dx * ofz - dz * ofx) / denom;
            const tOther = (dx * fz - dz * fx) / denom;
            if (tSelf > 1.5 && tSelf < crossRange && tOther > -3.0 && tOther < crossRange) {
              const etaSelf = tSelf / Math.max(3.0, spd);
              const etaOther = Math.max(0, tOther) / Math.max(3.0, otherSpd);
              if (Math.abs(etaSelf - etaOther) < 1.25) {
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
    }
  }

  // 4. Police cruisers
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

  // 5. Pedestrians on the road ahead (via spatial grid)
  if (_npcGridUsed.length > 0) {
    const nEndX = vehicle.x + fx * lookDist;
    const nEndZ = vehicle.z + fz * lookDist;
    const npcLat = dim.hx + 0.75;
    const nPad = npcLat + 1.0;
    const nMinCx = Math.floor((Math.min(vehicle.x, nEndX) - nPad) * GRID_INV_CELL);
    const nMaxCx = Math.floor((Math.max(vehicle.x, nEndX) + nPad) * GRID_INV_CELL);
    const nMinCz = Math.floor((Math.min(vehicle.z, nEndZ) - nPad) * GRID_INV_CELL);
    const nMaxCz = Math.floor((Math.max(vehicle.z, nEndZ) + nPad) * GRID_INV_CELL);
    for (let cx = nMinCx; cx <= nMaxCx; cx++) {
      for (let cz = nMinCz; cz <= nMaxCz; cz++) {
        const cell = _npcGrid.get(gridKey(cx, cz));
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const n = cell[i];
          const dx = n.x - vehicle.x, dz = n.z - vehicle.z;
          const ahead = dx * fx + dz * fz;
          if (ahead > frontOffset * 0.5 && ahead < lookDist && Math.abs((n.y || 0) - vy) < 2.2) {
            if (Math.abs(dx * rx + dz * rz) < npcLat) {
              consider(Math.max(0, ahead - frontOffset - 0.8), 0, 'npc', false);
            }
          }
        }
      }
    }
  }

  return best;
}

function syncProgressToPosition(vehicle, route) {
  const hint = vehicle._segIdx !== undefined ? vehicle._segIdx : -1;
  projectOntoRouteInto(route, vehicle.x, vehicle.z, hint, vehicle.yaw, _projOut);
  vehicle._segIdx = _projOut.segIdx;
  vehicle.trafficProgress = _projOut.progress;
}

function resolveTrafficSlide(vehicle, nx, nz, dt) {
  if (Math.abs(nx - vehicle.x) < 1e-4 && Math.abs(nz - vehicle.z) < 1e-4) return;
  const baseY = (Number.isFinite(vehicle.y) ? vehicle.y : 0.2) + 0.45;
  const r = TRAFFIC_PROBE_RADIUS;
  if (!isStaticBoxBlocked(nx, nz, baseY, r)) {
    vehicle.x = nx;
    vehicle.z = nz;
    vehicle._touchingWall = false;
    return;
  }
  if (!isStaticBoxBlocked(nx, vehicle.z, baseY, r)) vehicle.x = nx;
  else if (!isStaticBoxBlocked(vehicle.x, nz, baseY, r)) vehicle.z = nz;

  // Only the rejected part of the movement contributes to a wall impact.
  if (!vehicle._touchingWall) {
    const impactSpeed = Math.hypot(nx - vehicle.x, nz - vehicle.z) / dt;
    if (impactSpeed > 3.2) sfx.crash({ x: nx, y: baseY, z: nz }, Math.min(1, impactSpeed / 23));
  }
  vehicle._touchingWall = true;
}

let trafficFrame = 0;

// Preserve bumper spacing across route wrap and transitions into local steering.
function routeClearance(vehicle, route) {
  let free = Infinity;
  if (!route.cars) return free;
  for (const other of route.cars) {
    if (other === vehicle) continue;
    const gap = wrapDistance(other.trafficProgress - vehicle.trafficProgress, route.totalLength);
    free = Math.min(free, gap - vehicle._dim.frontOffset - other._dim.hz - 4);
  }
  return Math.max(0, free);
}

function trafficRoadHeight({x, z, trafficRoute}) {
  if (trafficRoute?.graded) return terrainH(x, z) + .105;
  if (z < I88.southEnd) return terrainH(x, z) + mountainRoad.dy + .02;
  // Traffic can spawn or return from distant simulation directly on the deck.
  return computeSupportFloor(x, z, I88.bridgeY, .3) + .02;
}

export function updateCityTraffic(dt) {
  trafficFrame++;
  const stepDt = Math.min(Math.max(dt || 0, 0), TRAFFIC_MAX_DT);
  if (stepDt <= 0) return;

  const guest = hooks.mpIsGuest ? hooks.mpIsGuest() : false;
  const mpActive = hooks.mpActive ? hooks.mpActive() : false;
  const localId = (mpActive && hooks.mpLocalId) ? hooks.mpLocalId() : null;
  const activePlayerCar = gameState.inCar ? vehicles[gameState.activeCarIndex] : null;
  const px = player.x;
  const pz = player.z;
  const camX = camera.position.x;
  const camZ = camera.position.z;

  if (!guest) {
    clearGrid(_vehGridUsed);
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (!v || v.despawned || !Number.isFinite(v.x) || !Number.isFinite(v.z)) continue;
      v._fx = Math.sin(v.yaw);
      v._fz = Math.cos(v.yaw);
      v._spd = Math.hypot(v.velX || 0, v.velZ || 0) || Math.abs(v.speed || 0);
      v._dim = getVehicleDimensions(v);
      if (v.isTraffic && v.trafficRoute && !v.destroyed) {
        const route = v.trafficRoute;
        if (!route.cars) route.cars = [];
        if (route.frame !== trafficFrame) {
          route.frame = trafficFrame;
          route.cars.length = 0;
        }
        route.cars.push(v);
      }
      insertIntoGrid(_vehGrid, _vehGridUsed, v.x, v.z, v);
    }

    clearGrid(_npcGridUsed);
    const npcCullSq = (TRAFFIC_LOD_DIST + 48) * (TRAFFIC_LOD_DIST + 48);
    for (let i = 0; i < npcs.length; i++) {
      const n = npcs[i];
      if (!n || n.spawned === false || n.asleep) continue;
      const ndx = n.x - px, ndz = n.z - pz;
      if (ndx * ndx + ndz * ndz <= npcCullSq) {
        insertIntoGrid(_npcGrid, _npcGridUsed, n.x, n.z, n);
      }
    }
  }

  for (let ti = 0; ti < trafficCars.length; ti++) {
    const vehicle = trafficCars[ti];
    if (vehicle.destroyed || vehicle.despawned) continue;

    const wasRouteOnly = vehicle._routeOnly;
    vehicle._routeOnly = false;
    if (guest) {
      const gdx = vehicle.x - px, gdz = vehicle.z - pz;
      const gSpd = vehicle.speed || 0;
      if (gdx * gdx + gdz * gdz <= TRAFFIC_LOD_DIST_SQ && Math.abs(gSpd) > 0.01 && Array.isArray(vehicle.wheelSpinners)) {
        const wheelStep = (gSpd * stepDt) / getVehicleDimensions(vehicle).wheelR;
        const spinners = vehicle.wheelSpinners;
        for (let w = 0; w < spinners.length; w++) spinners[w].rotation.x += wheelStep;
      }
      continue;
    }

    if (!vehicle.isTraffic || vehicle === activePlayerCar) continue;
    if (mpActive && hooks.mpCarOwner) {
      let vIdx = vehicle._vehicleIdx;
      if (vIdx === undefined || vIdx < 0 || vehicles[vIdx] !== vehicle) {
        vIdx = vehicles.indexOf(vehicle);
        vehicle._vehicleIdx = vIdx;
      }
      const owner = hooks.mpCarOwner(vIdx);
      if (owner && owner !== localId) continue;
    }

    const route = vehicle.trafficRoute || cityRoute;
    const ldx = vehicle.x - px, ldz = vehicle.z - pz;
    const distSq = ldx * ldx + ldz * ldz;

    vehicle._routeOnly = distSq > (wasRouteOnly ? TRAFFIC_LOD_DIST_SQ : (TRAFFIC_LOD_DIST + 12) ** 2);
    // Tier-2 distant LOD (>260m): throttle route & transform updates to 0.25s intervals
    // Tier-1 mid LOD (140m..260m): smooth route glide every frame with zero sensor cost
    if (vehicle._routeOnly) {
      vehicle._lodAcc = (vehicle._lodAcc || 0) + stepDt;
      if (distSq > TRAFFIC_LOD_FAR_DIST_SQ && vehicle._lodAcc < TRAFFIC_LOD_INTERVAL) continue;
      const lodDt = vehicle._lodAcc;
      vehicle._lodAcc = 0;
      vehicle._probeTimer = 0;
      vehicle._reverseTimer = vehicle._stuckTimer = 0;
      vehicle._laneShift = vehicle._laneShiftTarget = 0;
      const cruise = getCornerSpeedCap(vehicle, route, vehicle.trafficSpeed);
      const free = routeClearance(vehicle, route);
      const advance = Math.min(cruise, free / 0.85) * lodDt;
      vehicle.trafficProgress = wrapDistance(vehicle.trafficProgress + advance, route.totalLength);
      routePointInto(route, vehicle.trafficProgress, _pt0);
      vehicle.x = _pt0.x;
      vehicle.z = _pt0.z;
      vehicle.yaw = _pt0.yaw;
      vehicle._segIdx = _pt0.segIdx;
      vehicle.speed = advance / lodDt;
      vehicle.velX = Math.sin(_pt0.yaw) * vehicle.speed;
      vehicle.velZ = Math.cos(_pt0.yaw) * vehicle.speed;
      if (route.elevated || route.graded) vehicle.y = trafficRoadHeight(vehicle);
      else if (vehicle.x>2100 || vehicle.z<-700) vehicle.y=terrainH(vehicle.x,vehicle.z)+.12;
      vehicle.root.position.set(vehicle.x, vehicle.y, vehicle.z);
      vehicle.root.rotation.y = vehicle.yaw;
      if (vehicle.driver && vehicle.driver.mesh) vehicle.driver.mesh.visible = false;
      continue;
    }

    vehicle._lodAcc = 0;

    // Ensure cached heading/dimensions exist even if a vehicle is outside the vehicles array
    if (vehicle._dim === undefined) vehicle._dim = getVehicleDimensions(vehicle);
    vehicle._fx = Math.sin(vehicle.yaw);
    vehicle._fz = Math.cos(vehicle.yaw);

    // Staggered forward & intersection sensor
    vehicle._probeTimer = (vehicle._probeTimer ?? ((vehicle._probePhase || 0) * TRAFFIC_OBSTACLE_INTERVAL)) - stepDt;
    if (vehicle._probeTimer <= 0) {
      vehicle._probeTimer = TRAFFIC_OBSTACLE_INTERVAL;
      const res = senseTrafficAhead(vehicle, activePlayerCar);
      vehicle._blocked = res.blocked;
      vehicle._blockReason = res.reason;
      vehicle._leadDist = res.dist;
      vehicle._leadSpeed = res.leadSpeed;
      vehicle._oncoming = res.oncoming;
    }
    const blocked = !!vehicle._blocked;
    const leadDist = Number.isFinite(vehicle._leadDist) ? vehicle._leadDist : Infinity;
    const leadSpeed = Number.isFinite(vehicle._leadSpeed) ? vehicle._leadSpeed : Infinity;

    // Horn honk when player or oncoming wrong-way vehicle blocks the lane
    vehicle._hornCooldown = Math.max(0, (vehicle._hornCooldown || 0) - stepDt);
    if (blocked && (vehicle._blockReason === 'player' || vehicle._oncoming)) {
      vehicle._blockTimer = (vehicle._blockTimer || 0) + stepDt;
      if (vehicle._blockTimer > 0.65 && vehicle._hornCooldown <= 0) {
        sfx.horn(vehicle);
        vehicle._hornCooldown = 5.0;
      }
    } else {
      vehicle._blockTimer = 0;
    }

    // Smart lane shift: pull right for oncoming traffic, or pass left around stationary/slow vehicles
    if (vehicle._oncoming && leadDist < 22.0 && senseSideClear(vehicle, 1.65)) {
      vehicle._laneShiftTarget = 1.65;
      vehicle._passHoldTimer = 0.85;
      vehicle._passWaitTimer = 0;
    } else if (
      blocked &&
      leadDist < 18.0 && leadSpeed < 0.6 &&
      (vehicle._blockReason === 'vehicle' || vehicle._blockReason === 'world')
    ) {
      vehicle._passWaitTimer = (vehicle._passWaitTimer || 0) + stepDt;
      const passDelay = 1.4;
      if (vehicle._passWaitTimer > passDelay && vehicle._laneShiftTarget === 0 && senseSideClear(vehicle, TRAFFIC_PASS_OFFSET)) {
        vehicle._laneShiftTarget = TRAFFIC_PASS_OFFSET;
        vehicle._passHoldTimer = 2.2;
        vehicle._passWaitTimer = 0;
      }
    } else if (!blocked) {
      vehicle._passWaitTimer = 0;
    }

    if (vehicle._laneShiftTarget !== 0) {
      vehicle._passHoldTimer -= stepDt;
      if (vehicle._passHoldTimer <= 0 && !blocked && vehicle._laneShiftTarget !== 0) {
        if (senseSideClear(vehicle, -vehicle._laneShift)) {
          vehicle._laneShiftTarget = 0;
        } else {
          vehicle._passHoldTimer = 0.35;
        }
      }
    }

    const shiftRate = vehicle._laneShiftTarget !== 0 ? 3.8 : 2.6;
    const shiftDiff = vehicle._laneShiftTarget - (vehicle._laneShift || 0);
    vehicle._laneShift = (vehicle._laneShift || 0) + Math.max(-shiftRate * stepDt, Math.min(shiftRate * stepDt, shiftDiff));

    // Analytical pure-pursuit steering target
    syncProgressToPosition(vehicle, route);
    const curSpeed = vehicle.speed || 0;
    const isHeavy = Boolean(vehicle.isSemiTruck || vehicle.isBus);
    const lookAheadDist = Math.min(14, Math.max(4, Math.abs(curSpeed) * 0.42 + 2));
    routePointInto(route, vehicle.trafficProgress + lookAheadDist, _ptSteer);
    const steerSeg = _ptSteer.segIdx;
    const laneShift = vehicle._laneShift || 0;
    const goalX = _ptSteer.x + route.segRightX[steerSeg] * laneShift;
    const goalZ = _ptSteer.z + route.segRightZ[steerSeg] * laneShift;
    const desiredYaw = Math.atan2(goalX - vehicle.x, goalZ - vehicle.z);
    const fwdYawDiff = wrapYawDiff(desiredYaw - vehicle.yaw);

    // Kinematic cruise, cornering, and headway controller
    let cruiseSpeed = getCornerSpeedCap(vehicle, route, vehicle.trafficSpeed);
    if (Math.abs(fwdYawDiff) > 0.35) {
      cruiseSpeed *= Math.max(0.55, 1 - Math.abs(fwdYawDiff) * 0.45);
    }
    let targetSpeed = cruiseSpeed;

    if (blocked) {
      const curSpd = Math.max(0, curSpeed);
      const minGap = vehicle._blockReason === 'intersection' ? 2.4 : 3.2;
      const brakeCap = isHeavy ? 15.0 : 22.0;
      const matchSpd = Math.min(cruiseSpeed, leadSpeed);
      const gap = Math.max(0, leadDist - minGap - curSpd * TRAFFIC_OBSTACLE_INTERVAL);
      const safeSpeed = Math.sqrt(matchSpd * matchSpd + 2 * brakeCap * 0.72 * gap);
      targetSpeed = Math.min(cruiseSpeed, safeSpeed, gap / 0.95);
    }

    targetSpeed = limitAtStop(vehicle, targetSpeed, stepDt);

    // Reverse recovery only when boxed in and unable to pass laterally
    if (blocked && vehicle._blockReason === 'world' && curSpeed < TRAFFIC_STUCK_SPEED && vehicle._laneShiftTarget === 0) {
      vehicle._stuckTimer = (vehicle._stuckTimer || 0) + stepDt;
    } else {
      vehicle._stuckTimer = 0;
    }

    if (vehicle._reverseTimer > 0) {
      vehicle._reverseTimer -= stepDt;
      targetSpeed = senseRearClear(vehicle) ? -3.5 : 0;
    } else if (vehicle._stuckTimer > TRAFFIC_STUCK_TIME) {
      if (senseRearClear(vehicle)) {
        vehicle._reverseTimer = TRAFFIC_REVERSE_TIME;
        vehicle._reverseSteer = senseSideClear(vehicle, TRAFFIC_PASS_OFFSET) ? -0.35 : 0.35;
        targetSpeed = -3.5;
      }
      vehicle._stuckTimer = 0;
    }

    // Punchy acceleration and strong braking tuned for higher speeds
    const accelRate = isHeavy ? 7.0 : 10.8;
    const brakeRate = isHeavy ? 16.0 : (blocked && leadDist < 5.0 ? 28.0 : 22.0);
    const deltaV = targetSpeed - curSpeed;
    const maxStep = (deltaV < 0 ? brakeRate : accelRate) * stepDt;
    vehicle.speed = Math.abs(deltaV) <= maxStep ? targetSpeed : curSpeed + Math.sign(deltaV) * maxStep;

    // Natural heading integration
    let yawDiff = 0;
    if (vehicle.speed >= -0.05) {
      yawDiff = fwdYawDiff;
      const maxYawRate = isHeavy ? 2.15 : 3.1;
      const steerFactor = Math.min(1, Math.max(0.32, Math.abs(vehicle.speed) / 3.8));
      const yawStep = Math.max(-maxYawRate * stepDt, Math.min(maxYawRate * stepDt, yawDiff * Math.min(1, stepDt * 7.5) * steerFactor));
      vehicle.yaw = wrapYawDiff(vehicle.yaw + yawStep);
    } else {
      yawDiff = vehicle._reverseSteer || 0;
      vehicle.yaw = wrapYawDiff(vehicle.yaw + yawDiff * Math.abs(vehicle.speed) * 0.35 * stepDt);
    }

    const newFx = Math.sin(vehicle.yaw);
    const newFz = Math.cos(vehicle.yaw);
    const nx = vehicle.x + newFx * vehicle.speed * stepDt;
    const nz = vehicle.z + newFz * vehicle.speed * stepDt;
    resolveTrafficSlide(vehicle, nx, nz, stepDt);
    vehicle.trafficProgress = wrapDistance(vehicle.trafficProgress + Math.max(0, vehicle.speed) * stepDt, route.totalLength);

    vehicle.velX = newFx * vehicle.speed;
    vehicle.velZ = newFz * vehicle.speed;

    if (route.elevated || route.graded) vehicle.y = trafficRoadHeight(vehicle);
    vehicle.root.position.set(vehicle.x, vehicle.y, vehicle.z);
    vehicle.root.rotation.y = vehicle.yaw;

    if (Math.abs(vehicle.speed) > 0.01 && Array.isArray(vehicle.wheelSpinners)) {
      const wheelStep = (vehicle.speed * stepDt) / vehicle._dim.wheelR;
      const spinners = vehicle.wheelSpinners;
      for (let w = 0; w < spinners.length; w++) spinners[w].rotation.x += wheelStep;
    }

    const targetSteer = Math.max(-0.44, Math.min(0.44, yawDiff * 1.35));
    const prevSteer = vehicle.steerAngle || 0;
    const visualSteer = prevSteer + (targetSteer - prevSteer) * Math.min(1, stepDt * 12);
    vehicle.steerAngle = visualSteer;
    if (Array.isArray(vehicle.wheelPivots)) {
      if (vehicle.wheelPivots[0]) vehicle.wheelPivots[0].rotation.y = visualSteer;
      if (vehicle.wheelPivots[1]) vehicle.wheelPivots[1].rotation.y = visualSteer;
    }

    const driver = vehicle.driver;
    if (driver && driver.mesh) {
      const ddx = vehicle.x - camX, ddz = vehicle.z - camZ;
      driver.mesh.visible = (ddx * ddx + ddz * ddz) < VEHICLE_LOD_FAR2;
    }
  }

  for (let index = ejectedDrivers.length - 1; index >= 0; index--) {
    const driver = ejectedDrivers[index];
    driver.timer -= stepDt;
    if (driver.timer <= 0) {
      scene.remove(driver.mesh);
      freeGeo(driver.mesh);
      ejectedDrivers.splice(index, 1);
      continue;
    }
    const { mesh, vehicle } = driver;
    const u = mesh.userData;
    const elapsed = 8 - driver.timer;
    const dx = vehicle.x - mesh.position.x;
    const dz = vehicle.z - mesh.position.z;
    mesh.rotation.y = Math.atan2(-dx, -dz);
    poseNpcGuard(u, 1, elapsed * 8);
    const shake = Math.max(0, Math.sin(elapsed * 6));
    u.armR.rotation.x += 0.65 * shake;
    u.elbowR.rotation.x -= 0.6 * shake;
    u.torso.rotation.set(-0.14, 0.15 * Math.sin(elapsed * 6), 0);
    u.head.rotation.y = -0.12 * Math.sin(elapsed * 8);
    u.legL.rotation.x = 0.18;
    u.legR.rotation.x = -0.18;
  }
}

export function adoptTrafficProgress() {
  for (let i = 0; i < trafficCars.length; i++) {
    const vehicle = trafficCars[i];
    if (!vehicle.isTraffic) continue;
    const route = vehicle.trafficRoute || cityRoute;
    projectOntoRouteInto(route, vehicle.x, vehicle.z, -1, vehicle.yaw, _projOut);
    vehicle._segIdx = _projOut.segIdx;
    vehicle.trafficProgress = _projOut.progress;
    vehicle._laneShift = 0;
    vehicle._laneShiftTarget = 0;
  }
}

Object.assign(hooks, { mpAdoptTraffic: adoptTrafficProgress });
