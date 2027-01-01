import * as THREE from 'three';
import { poseSpear } from './verdant.js';
import { terrainH, AO, aura, gameState, hooks, keys, lampPosts, manholeOpen, npcs, player, pushFeed, smashableCrates, hazardBarrels, worldPickups } from './state.js';
import { camera, scene, worldRoot } from './engine.js';
import { levelData } from './levelData.js';
import { sfx } from './audio.js';
import { applyRemoteCarSeatEvent, explodeVehicle, igniteVehicle, seatLocalPos, seatCapacity, vehicles, enterVehicle } from './vehicles.js';
import { buildPlayerRigMesh, dressPlayer, syncEquippedMeshes } from './player.js';
import { buildNpcMeshRaw, buildSleepZzzGroup, buildCopMesh, buildCopCarMesh, lootFor, damageNpcBase, hurtCop, killRat, clearWantedLevel, rats, tracer } from './npcs.js';
import { addLeftItemToBag, collectPickup, buildRightWeaponMesh, destroyCrate, destroyBarrel, freeGeo, getNetSeq, removePickupByNetId, setNetSeq, rocketImpact, spawnRocket, spawnNetWiener, spawnParticles, spawnWorldPickup } from './items.js';
import { knockOverLamppostBase, restoreLamppostVisuals } from './world.js';
import { disposeCharacterRig, setCharacterLOD } from './characterModels.js';
import { setDoorOpenRemote } from './doors.js';

import { initLobby } from './onlineLobby.js';
import { styleCode, outfit } from './onlineStyle.js';
import { settings, startMatch, endMatch, configure, matchSnapshot, receiveSnapshot, matchEvent } from './onlineMatch.js';

let lobby, loadingUntil=0;
function launch() {
  if (settings.live || !isActive()) return;
  // Slow clients may compile their first gameplay shaders synchronously.
  loadingUntil=performance.now()+30000;
  lobby.hide(isHost());
  showLobbyPanel(false);
  dressPlayer(outfit(lobby.wardrobe.code));
  startMatch(multiplayer);
  lobby.refresh();
}

const _jqa = new THREE.Quaternion(), _jqc = new THREE.Quaternion();      
const _rayOrigin = new THREE.Vector3();
const _rayDir = new THREE.Vector3();
const _sphereCenter = new THREE.Vector3();
const _toCenter = new THREE.Vector3();

const INTERP_DELAY = 100;                    
const MAX_EXTRAP_MS = 120;                 
const TELEPORT_SNAP_DIST = 15;             
const STREAM_MS = 125;
const PLAYER_MS = 50;                    
const CAR_MS = 80;
const CONNECT_TIMEOUT_MS = 10000;      
const PEER_STALE_MS = 7500;               

const PEER_CONFIG = {
  debug: 1,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun3.l.google.com:19302' },
      { urls: 'stun:stun4.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' },
    ],
    iceCandidatePoolSize: 4,
  },
};

const WEAPON_BALLISTICS = {
  fists:          { damage: 18, range: 3.0, pellets: 1, spread: 0 },
  bat:            { damage: 28, range: 3.4, pellets: 1, spread: 0 },
  crowbar:        { damage: 30, range: 3.4, pellets: 1, spread: 0 },
  knife:          { damage: 32, range: 3.0, pellets: 1, spread: 0 },
  katana:         { damage: 45, range: 3.8, pellets: 1, spread: 0 },
  pistol:         { damage: 24, range: 95,  pellets: 1, spread: 0.006 },
  glock:          { damage: 24, range: 95,  pellets: 1, spread: 0.006 },
  smg:            { damage: 16, range: 75,  pellets: 1, spread: 0.022 },
  uzi:            { damage: 16, range: 75,  pellets: 1, spread: 0.022 },
  rifle:          { damage: 28, range: 135, pellets: 1, spread: 0.010 },
  ak47:           { damage: 30, range: 135, pellets: 1, spread: 0.012 },
  m4:             { damage: 27, range: 140, pellets: 1, spread: 0.008 },
  sniper:         { damage: 85, range: 220, pellets: 1, spread: 0.001 },
  shotgun:        { damage: 15, range: 45,  pellets: 6, spread: 0.075 },
  hotdog_shooter: { damage: 22, range: 75,  pellets: 1, spread: 0.010 },
};

export const multiplayer = {
  mode: 'single', peer: null, hostConnection: null, connections: new Map(),
  remotePlayers: new Map(), roomCode: '', hostUsername: '', localId: '1', hostId: '1', playerCount: 1,
  playerOrder: ['1'], carOwners: new Map(),
  lastPlayerSend: 0, lastWorldSend: 0, lastVehicleSend: 0, lastJetSend: 0,
  lastHostHeard: 0, heartbeatTimer: null, connectTimer: null,
  migrating: false, grantBypass: -1, seatGrantBypass: '', worldVersion: 0, lastDigestReq: 0,
  hasWelcomed: false,
  worldStreamStats: { rowsSent: 0, rowsTotal: 0, cumSent: 0, cumTotal: 0 },
  remoteJet: null, remoteJetBuf: null,
  username: 'PLAYER',
};

const npcBuf = new Map();
const carBuf = new Map();
const seatReservations = new Map();
const remoteCops = new Map();
const remotePcars = new Map();
const ratBuf = new Map();
const pendingPickups = new Map();
const hitCooldown = new Map();
const activeTracers = [];
const targetRayOrigin = new THREE.Vector3();
const targetRayDirection = new THREE.Vector3();
const targetCenter = new THREE.Vector3();
const targetOffset = new THREE.Vector3();
let playerTargetCard = null;
let playerTargetHealthFill = null;
let playerTargetName = null;
let playerTargetHealth = null;
let lastStreamVersion = -1;

// -----------------------------------------------------------------------------
// HOST WORLD SYNC — per-connection delta + interest-managed streams.
// Each guest receives only the NPC/rat rows that changed since the last send to
// it AND that fall within its interest radius (or are in combat). Cops, cars,
// pcars and the jet are always sent in full (guests index cops/pcars as a
// complete set). The always-present worldVersion lets a guest spot a gap and
// fall back to the digest_req full-sync recovery path. Row building reuses
// scratch arrays; only changed rows allocate a private copy for the wire.
// -----------------------------------------------------------------------------
const WORLD_STREAM_INTEREST2 = 250 * 250;
const worldStreamState = new Map(); // guestId -> { npc: Map(id->row), rat: Map(i->row) }
const _wsNpcRow = new Array(9);
const _wsRatRow = new Array(4);
let _wsRowsSent = 0, _wsRowsTotal = 0;
let _wsCars = null, _wsCops = null, _wsPcars = null, _wsJet = null;

function npcInCombat(n) {
  return n.hostile || n.alertState === 'chasing' || n.alertState === 'searching'
    || (n.fleeTimer || 0) > 0 || (n.stunTimer || 0) > 0
    || n.hp < n.maxHp || n.asleep || n.picked;
}

function getWsState(id) {
  let st = worldStreamState.get(id);
  if (!st) { st = { npc: new Map(), rat: new Map() }; worldStreamState.set(id, st); }
  return st;
}

// Compare a freshly-built scratch row with the last row sent to this guest.
// Returns a private copy when it changed (or is new); null when identical.
function diffWsRow(map, id, scratch) {
  const prev = map.get(id);
  if (prev !== undefined) {
    let same = true;
    for (let i = 0; i < scratch.length; i++) {
      if (prev[i] !== scratch[i]) { same = false; break; }
    }
    if (same) return null;
  }
  const copy = scratch.slice();
  map.set(id, copy);
  return copy;
}

// Cops/cars/pcars/jet are identical for every guest, so build them once a tick.
function buildWorldStreamShared() {
  _wsCars = vehicles.map((v, i) => [i, r2(v.x), r2(v.y), r2(v.z), r3(v.yaw), r2(v.speed), r3(v.steerAngle || 0), v.gearIndex, Math.round(v.rpm || 0), v.isTraffic ? 1 : 0, v.destroyed ? 1 : 0, v.onFire ? 1 : 0, Math.round(v.hp)]);
  _wsCops = AO.cops.map(c => [c.netId, r2(c.x), r2(c.z), r2(c.mesh.position.y), Math.round(c.hp)]);
  _wsPcars = AO.cars.map(c => [c.netId, r2(c.x), r2(c.z), r2(c.mesh.position.y), r3(c.yaw), r2(c.sp)]);
  _wsJet = multiplayer.remoteJet || hooks.mpJetDigest();
}

function buildWorldStreamFor(id) {
  const st = getWsState(id);
  const remote = multiplayer.remotePlayers.get(id);
  const gx = remote && Number.isFinite(remote.x) ? remote.x : player.x;
  const gz = remote && Number.isFinite(remote.z) ? remote.z : player.z;

  let rowsSent = 0, rowsTotal = 0;
  const npcRows = [];
  for (let i = 0; i < npcs.length; i++) {
    const n = npcs[i];
    const dx = n.x - gx, dz = n.z - gz;
    const combat = npcInCombat(n);
    if (dx * dx + dz * dz > WORLD_STREAM_INTEREST2 && !combat) {
      st.npc.delete(n.id); // force a fresh send if it returns to range
      continue;
    }
    rowsTotal++;
    _wsNpcRow[0] = n.id;
    _wsNpcRow[1] = r2(n.x);
    _wsNpcRow[2] = r2(n.z);
    _wsNpcRow[3] = r3(n.yaw);
    _wsNpcRow[4] = Math.round(n.hp);
    _wsNpcRow[5] = r2(n.walkCycle || 0);
    _wsNpcRow[6] = npcFlags(n);
    _wsNpcRow[7] = r2(n.punchTimer || 0);
    _wsNpcRow[8] = n.punchSide || 0;
    const row = diffWsRow(st.npc, n.id, _wsNpcRow);
    if (row) { npcRows.push(row); rowsSent++; }
  }

  const ratRows = [];
  for (let i = 0; i < rats.length; i++) {
    const r = rats[i];
    const dx = r.x - gx, dz = r.z - gz;
    if (dx * dx + dz * dz > WORLD_STREAM_INTEREST2 && !r.dead) {
      st.rat.delete(i);
      continue;
    }
    rowsTotal++;
    _wsRatRow[0] = i;
    _wsRatRow[1] = r2(r.x);
    _wsRatRow[2] = r2(r.z);
    _wsRatRow[3] = r.dead ? 1 : 0;
    const row = diffWsRow(st.rat, i, _wsRatRow);
    if (row) { ratRows.push(row); rowsSent++; }
  }

  _wsRowsSent = rowsSent;
  _wsRowsTotal = rowsTotal;
  return {
    type: 'wstream', v: multiplayer.worldVersion,
    npcs: npcRows,
    match: matchSnapshot(),
    planes: hooks.fleetRows?.(),
    flightTime: hooks.flightTime?.(),
    cars: _wsCars,
    cops: _wsCops,
    pcars: _wsPcars,
    rats: ratRows,
    jet: _wsJet,
    heat: r2(AO.heat), lead: r2(hooks.mpFestivalLead()), jobs:hooks.packJobs?.(),
  };
}

function sendWorldStreams() {
  buildWorldStreamShared();
  let sent = 0, total = 0;
  for (const [id, conn] of multiplayer.connections) {
    if (!conn.open) continue;
    const packet = buildWorldStreamFor(id);
    sent += _wsRowsSent;
    total += _wsRowsTotal;
    try { conn.send(packet); } catch (_) {}
  }
  const stats = multiplayer.worldStreamStats;
  stats.rowsSent = sent;
  stats.rowsTotal = total;
  stats.cumSent += sent;
  stats.cumTotal += total;
}

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const r3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
const isHost = () => multiplayer.mode === 'host';
const isGuest = () => multiplayer.mode === 'guest';
const isActive = () => multiplayer.mode !== 'single';
export const isMultiplayerActive = isActive;

const lerpAngle = (a, b, t) => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

function sanitizeUsername(raw, fallback = 'PLAYER') {
  const cleaned = String(raw || '').trim().toUpperCase().slice(0, 16);
  return cleaned || fallback;
}

function peerIdForUsername(raw) {
  const username = sanitizeUsername(raw, '');
  if (!username) return '';
  let hashA = 2166136261;
  let hashB = 2246822519;
  for (let i = 0; i < username.length; i++) {
    const code = username.charCodeAt(i);
    hashA = Math.imul(hashA ^ code, 16777619);
    hashB = Math.imul(hashB ^ (code + i), 3266489917);
  }
  return `gta-aura-host-${(hashA >>> 0).toString(36)}${(hashB >>> 0).toString(36)}`;
}

function syncLobbyRoomCodeUI() {
  const hostNameEl = document.getElementById('mp-lobby-host-name');
  if (hostNameEl) hostNameEl.textContent = multiplayer.hostUsername || multiplayer.roomCode || '----';
}

function setConnectionStatus(text, isError = false) {
  const statusEl = document.getElementById('mp-lobby-status') || document.getElementById('mp-status') || document.getElementById('mp-connection-status');
  if (statusEl) {
    statusEl.textContent = text;
    statusEl.style.color = isError ? '#fb7185' : '#fcd34d';
  }
  const roomLabel = document.getElementById('mp-room-label');
  if (roomLabel && !multiplayer.hostUsername && text) {
    roomLabel.textContent = text;
  }
}

function updateHud() {
  const pill = document.getElementById('multiplayer-hud');
  const startBtn = document.getElementById('btn-start-play');
  const label = startBtn && startBtn.querySelector('span');
  if (label) label.textContent = isActive() ? 'ENTER CITY (ONLINE)' : 'SINGLEPLAYER';
  if (!pill) return;
  if (!isActive()) { pill.classList.add('hidden'); return; }
  pill.classList.remove('hidden');
  const roomLabel = document.getElementById('mp-room-label');
  if (roomLabel) roomLabel.textContent = multiplayer.hostUsername || multiplayer.roomCode;
  const role = isHost() ? 'HOST' : 'GUEST';
  const countLabel = document.getElementById('mp-player-count');
  if (countLabel) {
    countLabel.textContent = `${multiplayer.playerCount} PLAYER${multiplayer.playerCount === 1 ? '' : 'S'} · ${role}`;
  }
}

function startHeartbeatLoop() {
  stopHeartbeatLoop();
  multiplayer.heartbeatTimer = setInterval(() => {
    if (!isActive()) return;
    const now = performance.now();
    sendMultiplayerState(now);
    checkPeerTimeouts(now);
  }, PLAYER_MS);
}

function stopHeartbeatLoop() {
  if (multiplayer.heartbeatTimer !== null) {
    clearInterval(multiplayer.heartbeatTimer);
    multiplayer.heartbeatTimer = null;
  }
}

function clearConnectTimer() {
  if (multiplayer.connectTimer !== null) {
    clearTimeout(multiplayer.connectTimer);
    multiplayer.connectTimer = null;
  }
}

function clearRemoteRender() {
  for (const rc of remoteCops.values()) { worldRoot.remove(rc.mesh); freeGeo(rc.mesh); }
  remoteCops.clear();
  for (const rc of remotePcars.values()) { worldRoot.remove(rc.mesh); freeGeo(rc.mesh); }
  remotePcars.clear();
  while (activeTracers.length > 0) {
    const tr = activeTracers.pop();
    scene.remove(tr.mesh);
    freeGeo(tr.mesh);
    if (tr.light) scene.remove(tr.light);
  }
  npcBuf.clear(); carBuf.clear(); ratBuf.clear(); pendingPickups.clear();
  multiplayer.remoteJet = null; multiplayer.remoteJetBuf = null;
}

export function mpResetConnectionState() {
  const localId = multiplayer.localId;
  if (settings.live) {
    lobby.hide();
    endMatch();
    dressPlayer(null);
    if (gameState.screen !== 'start') hooks.setScreen?.('start');
  }
  loadingUntil=0;
  stopHeartbeatLoop();
  clearConnectTimer();
  hooks.mpJetLeavePassenger?.();
  multiplayer.remoteJet = null;
  multiplayer.remoteJetBuf = null;
  // Peer.destroy() emits 'disconnected' synchronously. Detach the session
  // first so setupHostPeer cannot reconnect the room we are closing.
  const previous = multiplayer.peer;
  multiplayer.peer = null;
  multiplayer.mode = 'single';
  multiplayer.hostConnection = null;
  try { previous?.destroy(); } catch (_) {}
  multiplayer.connections.clear();
  multiplayer.carOwners.clear();
  multiplayer.playerCount = 1;
  multiplayer.roomCode = '';
  multiplayer.hostUsername = '';
  multiplayer.localId = '1';
  multiplayer.hostId = '1';
  multiplayer.playerOrder = ['1'];
  multiplayer.lastHostHeard = 0;
  multiplayer.migrating = false;
  multiplayer.grantBypass = -1;
  multiplayer.seatGrantBypass = '';
  seatReservations.clear();
  multiplayer.worldVersion = 0;
  multiplayer.hasWelcomed = false;
  lastStreamVersion = -1;
  const usernameInput = document.getElementById('mp-username-input');
  if (usernameInput) usernameInput.disabled = false;
  for (const v of vehicles) {
    const localOccupant = v.occupants.find(occupant => occupant.id === localId);
    v.occupants = localOccupant ? [localOccupant] : [];
    if (localOccupant && localOccupant.seat !== 0) {
      localOccupant.seat = 0;
      v.localSeat = 0;
      gameState.isPassenger = false;
    }
  }
  for (const remote of multiplayer.remotePlayers.values()) disposeRemoteVisuals(remote);
  multiplayer.remotePlayers.clear();
  clearRemoteRender();
  showLobbyStep('username');
  worldStreamState.clear();
  hitCooldown.clear();
  hooks.mpJetApplyRemote?.(null);
  if (playerTargetCard) playerTargetCard.style.display = 'none';
  syncLobbyRoomCodeUI();
  updateHud();
  updateLobbyPlayersUI();
}

function broadcast(data, exceptId = null) {
  for (const [id, conn] of multiplayer.connections) {
    if (id !== exceptId && conn.open) {
      try { conn.send(data); } catch (_) {}
    }
  }
}

function sendHost(data) {
  if (multiplayer.hostConnection?.open) {
    try { multiplayer.hostConnection.send(data); } catch (_) {}
  }
}

function getLocalVehicleData() {
  if (player.inCar && player.currentCar) {
    const c = player.currentCar;
    const yaw = c.yaw ?? c.mesh?.rotation.y ?? player.yaw ?? 0;
    const speed = c.speed || 0;
    return {
      x: r2(c.pos?.x ?? c.mesh?.position.x ?? player.x ?? 0),
      y: r2(c.pos?.y ?? c.mesh?.position.y ?? player.y ?? 0),
      z: r2(c.pos?.z ?? c.mesh?.position.z ?? player.z ?? 0),
      yaw: r3(yaw),
      speed: r2(speed),
      vx: r2(Math.sin(yaw) * speed),
      vy: 0,
      vz: r2(Math.cos(yaw) * speed),
      color: c.color ?? 0xdc2626,
      isCop: !!(c.isCopCar || c.isCop),
      isAircraft: !!(c.isAircraft || c.type === 'aircraft' || c.type === 'jet'),
    };
  }
  if (gameState.inCar && gameState.activeCarIndex >= 0) {
    const v = vehicles[gameState.activeCarIndex];
    if (v) {
      const yaw = v.yaw ?? v.root?.rotation.y ?? 0;
      const speed = v.speed || 0;
      const vx = v.velX !== undefined ? v.velX : Math.sin(yaw) * speed;
      const vz = v.velZ !== undefined ? v.velZ : Math.cos(yaw) * speed;
      const sound = !gameState.isPassenger && v.driveSound;
      return {
        audio: sound ? [Math.round(sound.rpm), r2(sound.load), r2(sound.brake), r2(sound.drift),
          sound.nitro ? 1 : 0, sound.grounded ? 1 : 0] : undefined,
        x: r2(v.x ?? v.root?.position.x ?? 0),
        y: r2(v.y ?? v.root?.position.y ?? 0),
        z: r2(v.z ?? v.root?.position.z ?? 0),
        yaw: r3(yaw),
        speed: r2(speed),
        vx: r2(vx),
        vy: 0,
        vz: r2(vz),
        color: v.color ?? v.bodyColor ?? 0xdc2626,
        isCop: !!(v.isCop || v.isCopCar),
        isAircraft: !!(v.isAircraft || v.isJet || v.type === 'aircraft' || v.type === 'jet'),
      };
    }
  }
  return null;
}

function vehicleSeatRoster() {
  return vehicles
    .filter(v => v.occupants?.length)
    .map(v => ({ car: v.uid, occupants: v.occupants.map(o => ({ id: o.id, seat: o.seat })) }));
}

function currentState() {
  const px = player.pos ? player.pos.x : player.x;
  const py = player.pos ? player.pos.y : player.y;
  const pz = player.pos ? player.pos.z : player.z;
  const vx = player.vel ? player.vel.x : (player.pvx || 0);
  const vy = player.vel ? player.vel.y : (player.pvy || 0);
  const vz = player.vel ? player.vel.z : (player.pvz || 0);
  const moving = Math.hypot(vx, vz) > 0.4 || !!(keys.KeyW || keys.KeyS || keys.KeyA || keys.KeyD);
  const passengerFlight = hooks.mpJetPassengerState();
  const localJet = passengerFlight || (() => {
    const jet = hooks.mpJetDigest();
    return jet?.flying && jet.owner === multiplayer.localId ? { ...jet, passenger: false, seat: 0 } : null;
  })();
  const aircraftYaw = localJet
    ? Math.atan2(2 * ((localJet.qw || 1) * (localJet.qy || 0) + (localJet.qx || 0) * (localJet.qz || 0)), 1 - 2 * ((localJet.qy || 0) ** 2 + (localJet.qz || 0) ** 2))
    : 0;
  const carData = localJet ? {
    x: localJet.x, y: localJet.y, z: localJet.z, yaw: aircraftYaw,
    speed: localJet.speed || 0, vx: 0, vy: 0, vz: 0,
    color: 0x475569, isCop: false, isAircraft: true,
  } : getLocalVehicleData();
  const inAircraft = !!localJet;
  const inCar = !!(gameState.inCar || player.inCar || carData);

  return {
    x: r2(px), y: r2(py), z: r2(pz),
    vx: r2(vx), vy: r2(vy), vz: r2(vz),
    yaw: r3(player.yaw), pitch: r3(player.pitch),
    crouching: !!(player.isCrouching ?? player.crouching),
    grounded: !!(player.onGround ?? player.grounded),
    moving,
    sprinting: !!(player.isSprinting || ((keys.ShiftLeft || keys.ShiftRight) && moving)),
    weapon: player.weapon || gameState.activeRightWeapon || 'fists',
    vault:!!(player.mantle.active&&player.mantle.vault),
    attacking: (player.attackTimer || 0) > 0,
    inCar,
    style: lobby?.wardrobe.code,
    plane: hooks.pilotedPlane?.(),
    missiles: hooks.missileRows?.(),
    inAircraft,
    carIdx: inAircraft ? -2 : gameState.activeCarIndex ?? -1,
    carSeat: inAircraft ? (localJet.passenger ? Math.max(1, multiplayer.playerOrder.indexOf(multiplayer.localId)) : 0) : gameState.inCar && gameState.activeCarIndex >= 0 ? (vehicles[gameState.activeCarIndex]?.localSeat ?? 0) : -1,
    car: inCar && carData ? carData : null,
    hp: Math.round(player.hp ?? gameState.hp ?? 100),
    maxHp: Math.round(gameState.maxHp || 100),
    bodyColor: levelData.params.player.bodyColor,
    accentColor: levelData.params.player.accentColor,
    name: multiplayer.username || (isHost() ? 'HOST' : multiplayer.localId),
  };
}

function makeNameTag(text) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(8,11,17,.72)'; ctx.fillRect(28, 10, 200, 44);
  ctx.strokeStyle = 'rgba(245,158,11,.8)'; ctx.lineWidth = 3; ctx.strokeRect(28, 10, 200, 44);
  ctx.fillStyle = '#fcd34d'; ctx.font = 'bold 28px Rajdhani, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 128, 33);
  const tex = new THREE.CanvasTexture(c);
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
  spr.scale.set(1.6, 0.4, 1);
  return spr;
}

function updateRemoteNameTag(remote, label) {
  if (!remote || !remote.tag) return;
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(8,11,17,.72)'; ctx.fillRect(28, 10, 200, 44);
  ctx.strokeStyle = 'rgba(245,158,11,.8)'; ctx.lineWidth = 3; ctx.strokeRect(28, 10, 200, 44);
  ctx.fillStyle = '#fcd34d'; ctx.font = 'bold 28px Rajdhani, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 33);
  const tex = new THREE.CanvasTexture(c);
  if (remote.tag.material.map) remote.tag.material.map.dispose();
  remote.tag.material.map = tex;
  remote.tag.material.needsUpdate = true;
}

function buildProxySedanMesh(colorHex = 0xdc2626) {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.35, metalness: 0.45 });
  const cabinMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2, metalness: 0.7 });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfef08a });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.62, 4.25), bodyMat);
  chassis.position.y = 0.56;
  chassis.castShadow = true;
  group.add(chassis);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.54, 2.15), cabinMat);
  cabin.position.set(0, 1.10, -0.15);
  cabin.castShadow = true;
  group.add(cabin);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.08, 2.05), bodyMat);
  roof.position.set(0, 1.38, -0.15);
  group.add(roof);

  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 12);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelOffsets = [[-0.92, 0.36, 1.32], [0.92, 0.36, 1.32], [-0.92, 0.36, -1.32], [0.92, 0.36, -1.32]];
  for (const [wx, wy, wz] of wheelOffsets) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(wx, wy, wz);
    group.add(w);
  }

  for (const sx of [-0.62, 0.62]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.08), headMat);
    hl.position.set(sx, 0.60, 2.13);
    group.add(hl);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.08), tailMat);
    tl.position.set(sx, 0.62, -2.13);
    group.add(tl);
  }
  return group;
}

function buildProxyAircraftMesh(colorHex = 0x475569) {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.3, metalness: 0.6 });
  const canopyMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.15, metalness: 0.8 });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xf97316 });

  const fuselage = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.9, 6.4), bodyMat);
  fuselage.position.y = 0.85;
  group.add(fuselage);

  const wings = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.14, 1.8), bodyMat);
  wings.position.set(0, 0.85, -0.3);
  group.add(wings);

  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.4, 1.1), bodyMat);
  tail.position.set(0, 1.65, -2.6);
  group.add(tail);

  const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.45, 1.7), canopyMat);
  canopy.position.set(0, 1.42, 0.85);
  group.add(canopy);

  const thruster = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.25, 10), glowMat);
  thruster.rotation.x = Math.PI / 2;
  thruster.position.set(0, 0.85, -3.25);
  group.add(thruster);

  return group;
}

function disposeProxyCar(remote) {
  if (!remote) return;
  if (remote.proxyCar) {
    scene.remove(remote.proxyCar);
    freeGeo(remote.proxyCar);
    remote.proxyCar = null;
    remote.proxyCarKey = null;
    remote.proxyCopLights = null;
  }
  if (remote.hiddenCarIdx !== undefined && remote.hiddenCarIdx >= 0) {
    const v = vehicles[remote.hiddenCarIdx];
    if (v?.root) {
      v.root.position.set(v.x, v.y, v.z);
      v.root.rotation.y = v.yaw;
      v.root.visible = true;
    }
    remote.hiddenCarIdx = -1;
  }
}

function disposeRemoteVisuals(remote) {
  if (!remote) return;
  disposeProxyCar(remote);
  if (remote.weaponMount && remote.limbs?.tpElbowR) {
    remote.limbs.tpElbowR.remove(remote.weaponMount);
    freeGeo(remote.weaponMount);
    remote.weaponMount = null;
  }
  if (remote.rig) {
    scene.remove(remote.rig);
    disposeCharacterRig(remote.rig);
    remote.rig = null;
  }
  if (remote.tag) {
    scene.remove(remote.tag);
    const m = remote.tag.material;
    if (m) { if (m.map) m.map.dispose(); m.dispose(); }
    remote.tag = null;
  }
}

function ensureRemoteRig(id, code) {
  let remote = multiplayer.remotePlayers.get(id);
  if (!remote) {
    remote = { x: 0, y: 0.18, z: 0, yaw: 0, snapshots: [], carSnapshots: [], hiddenCarIdx: -1 };
    multiplayer.remotePlayers.set(id, remote);
  }
  const look=styleCode(code ?? remote.style);
  if (remote.rig && remote.look !== look) disposeRemoteVisuals(remote);
  if (!remote.rig) {
    remote.look=look;
    const built = buildPlayerRigMesh(outfit(look));
    built.tpRig.visible = true;
    scene.add(built.tpRig);
    remote.rig = built.tpRig;
    remote.limbs = built;
    remote.tag = makeNameTag(remote.name || (id === multiplayer.hostId ? 'HOST' : id));
    scene.add(remote.tag);
    remote.weaponId = null;
  }
  return remote;
}

function setRemotePlayerName(id, rawName) {
  if (!id || id === multiplayer.localId) return;
  const cleanName = sanitizeUsername(rawName, id === multiplayer.hostId ? 'HOST' : id);
  const remote = ensureRemoteRig(id);
  if (remote.name !== cleanName) {
    remote.name = cleanName;
    updateRemoteNameTag(remote, cleanName);
    updateLobbyPlayersUI();
  }
}

function pushSnapshot(list, snap) {
  if (list.length > 0) {
    const prev = list[list.length - 1];
    const dist = Math.hypot((snap.x ?? 0) - (prev.x ?? 0), (snap.y ?? 0) - (prev.y ?? 0), (snap.z ?? 0) - (prev.z ?? 0));
    if (dist > TELEPORT_SNAP_DIST) {
      list.length = 0;
    }
  }
  list.push(snap);
  while (list.length > 12) list.shift();
}

function sampleSnapshotStream(list, renderT) {
  if (!list || list.length === 0) return null;
  if (list.length === 1) {
    const s = list[0];
    return { x: s.x, y: s.y, z: s.z, yaw: s.yaw, vx: s.vx || 0, vy: s.vy || 0, vz: s.vz || 0 };
  }
  const first = list[0];
  if (renderT <= first.t) {
    return { x: first.x, y: first.y, z: first.z, yaw: first.yaw, vx: first.vx || 0, vy: first.vy || 0, vz: first.vz || 0 };
  }
  for (let i = 0; i < list.length - 1; i++) {
    const a = list[i];
    const b = list[i + 1];
    if (renderT >= a.t && renderT <= b.t) {
      const span = Math.max(1, b.t - a.t);
      const alpha = (renderT - a.t) / span;
      return {
        x: a.x + (b.x - a.x) * alpha,
        y: a.y + (b.y - a.y) * alpha,
        z: a.z + (b.z - a.z) * alpha,
        yaw: lerpAngle(a.yaw || 0, b.yaw || 0, alpha),
        vx: a.vx + (b.vx - a.vx) * alpha,
        vy: a.vy + (b.vy - a.vy) * alpha,
        vz: a.vz + (b.vz - a.vz) * alpha,
      };
    }
  }
  const latest = list[list.length - 1];
  const lateMs = Math.max(0, renderT - latest.t);
  const extrapSec = Math.min(lateMs, MAX_EXTRAP_MS) / 1000;
  return {
    x: latest.x + (latest.vx || 0) * extrapSec,
    y: latest.y + (latest.vy || 0) * extrapSec,
    z: latest.z + (latest.vz || 0) * extrapSec,
    yaw: latest.yaw || 0,
    vx: latest.vx || 0,
    vy: latest.vy || 0,
    vz: latest.vz || 0,
  };
}

function feedRemoteState(id, s) {
  if (!s || id === multiplayer.localId) return;
  const hadRemote = multiplayer.remotePlayers.has(id);
  const prevName = multiplayer.remotePlayers.get(id)?.name;
  const remote = ensureRemoteRig(id,s.style);
  const now = performance.now();
  remote.lastHeard = now;
  if (!remote.snapshots) remote.snapshots = [];
  if (!remote.carSnapshots) remote.carSnapshots = [];

  pushSnapshot(remote.snapshots, {
    t: now,
    x: Number(s.x) || 0,
    y: Number(s.y) ?? 0.18,
    z: Number(s.z) || 0,
    vx: Number(s.vx) || 0,
    vy: Number(s.vy) || 0,
    vz: Number(s.vz) || 0,
    yaw: Number(s.yaw) || 0,
  });

  if (s.inCar && s.car) {
    const c = s.car;
    const cyaw = Number(c.yaw) || 0;
    const cspd = Number(c.speed) || 0;
    // Audio-only telemetry from the driver. Never change physics from these values.
    const vehicle = vehicles[s.carIdx];
    if (vehicle && s.carSeat === 0 && multiplayer.carOwners.get(s.carIdx) === id &&
        Array.isArray(c.audio) && c.audio.length === 6 && c.audio.every(Number.isFinite)) {
      const [rpm, load, brake, drift, nitro, grounded] = c.audio;
      const unit = n => Math.max(0, Math.min(1, n));
      vehicle.passengerSound = {
        expires: now + 500, speed: Math.min(150, Math.abs(cspd)), rpm: Math.max(0, Math.min(9500, rpm)),
        load: unit(load), brake: unit(brake), drift: unit(drift), nitro: !!nitro, grounded: !!grounded
      };
    }
    pushSnapshot(remote.carSnapshots, {
      t: now,
      x: Number(c.x) || 0,
      y: Number(c.y) || 0,
      z: Number(c.z) || 0,
      vx: c.vx !== undefined ? Number(c.vx) : Math.sin(cyaw) * cspd,
      vy: Number(c.vy) || 0,
      vz: c.vz !== undefined ? Number(c.vz) : Math.cos(cyaw) * cspd,
      yaw: cyaw,
    });
  } else {
    remote.carSnapshots.length = 0;
  }

  if (s.plane) hooks.syncPlane?.(s.plane);
  hooks.syncMissiles?.(id,s.missiles);
  Object.assign(remote, s);

  if (s.name) {
    remote.name = sanitizeUsername(s.name, id === multiplayer.hostId ? 'HOST' : id);
    updateRemoteNameTag(remote, remote.name);
  }

  if (!hadRemote || remote.name !== prevName) {
    updateLobbyPlayersUI();
  }
}

export function updateRemotePlayers(dt) {
  const now = performance.now();
  const renderT = now - INTERP_DELAY;

  for (let i = activeTracers.length - 1; i >= 0; i--) {
    const tr = activeTracers[i];
    tr.age += dt;
    const lifeRatio = 1 - tr.age / tr.ttl;
    if (lifeRatio <= 0) {
      scene.remove(tr.mesh);
      freeGeo(tr.mesh);
      if (tr.light) scene.remove(tr.light);
      activeTracers.splice(i, 1);
    } else {
      if (tr.mesh.material) tr.mesh.material.opacity = Math.max(0, lifeRatio);
      if (tr.light) tr.light.intensity = Math.max(0, tr.baseIntensity * lifeRatio);
    }
  }

  for (const [id, remote] of multiplayer.remotePlayers) {
    if (!remote.rig) continue;
    const rig = remote.rig;
    const limbs = remote.limbs;

    const _rdx = (remote.renderX ?? remote.x ?? 0) - player.x;
    const _rdz = (remote.renderZ ?? remote.z ?? 0) - player.z;
    const _rd2 = _rdx * _rdx + _rdz * _rdz;
    setCharacterLOD(rig, _rd2 < 900 ? 'high' : _rd2 < 6400 ? 'medium' : 'low');

    const pose = sampleSnapshotStream(remote.snapshots, renderT);
    const x = pose ? pose.x : (remote.x ?? 0);
    const y = pose ? pose.y : (remote.y ?? 0.18);
    const z = pose ? pose.z : (remote.z ?? 0);
    const yaw = pose ? pose.yaw : (remote.yaw || 0);

    remote.renderX = x;
    remote.renderY = y;
    remote.renderZ = z;
    remote.renderYaw = yaw;

    if (remote.inCar && remote.car) {
      const car = remote.car;
      const sharedVehicle = remote.carIdx >= 0 ? vehicles[remote.carIdx] : null;
      const sharedAircraft = !!(car.isAircraft && remote.carIdx === -2);
      if ((sharedVehicle || sharedAircraft) && remote.proxyCar) disposeProxyCar(remote);
      const carKey = `${car.isCop ? 'cop' : car.isAircraft ? 'air' : 'car'}:${car.color ?? 0xdc2626}`;
      if (!sharedVehicle && !sharedAircraft && (!remote.proxyCar || remote.proxyCarKey !== carKey)) {
        disposeProxyCar(remote);
        let group;
        if (car.isCop) {
          const built = buildCopCarMesh();
          group = built.group;
          remote.proxyCopLights = { lr: built.lr, lb: built.lb };
        } else if (car.isAircraft) {
          group = buildProxyAircraftMesh(car.color ?? 0x475569);
        } else {
          group = buildProxySedanMesh(car.color ?? 0xdc2626);
        }
        scene.add(group);
        remote.proxyCar = group;
        remote.proxyCarKey = carKey;
      }

      const driver = sharedVehicle && remote.carSeat === 0 &&
        multiplayer.carOwners.get(remote.carIdx) === id;
      // Passengers follow the driver's vehicle, never their own delayed echo.
      const cPose = sharedVehicle && !driver ? sharedVehicle : sampleSnapshotStream(remote.carSnapshots, renderT);
      const cx = cPose ? cPose.x : (car.x ?? x);
      const cy = cPose ? cPose.y : (car.y ?? y);
      const cz = cPose ? cPose.z : (car.z ?? z);
      const cyaw = cPose ? cPose.yaw : (car.yaw ?? yaw);

      remote.renderX = cx;
      remote.renderY = cy;
      remote.renderZ = cz;
      remote.renderYaw = cyaw;

      if (remote.proxyCar) {
        remote.proxyCar.visible = isActive();
        remote.proxyCar.position.set(cx, cy, cz);
        remote.proxyCar.rotation.y = cyaw;
      }

      if (remote.proxyCopLights) {
        const flash = Math.sin(now * 0.014) > 0;
        remote.proxyCopLights.lr.visible = flash;
        remote.proxyCopLights.lb.visible = !flash;
      }

      if (remote.hiddenCarIdx !== undefined && remote.hiddenCarIdx >= 0 && remote.hiddenCarIdx !== remote.carIdx) {
        if (vehicles[remote.hiddenCarIdx]?.root) vehicles[remote.hiddenCarIdx].root.visible = true;
        remote.hiddenCarIdx = -1;
      }
      if (driver) {
        const v = sharedVehicle;
        v.x = cx; v.y = cy; v.z = cz; v.yaw = cyaw;
        if (v.root) {
          v.root.position.set(cx, cy, cz);
          v.root.rotation.y = cyaw;
          v.root.visible = true;
        }
        remote.hiddenCarIdx = -1;
      }

      const seat = Number.isInteger(remote.carSeat) ? remote.carSeat : 0;
      const seatLocalX = car.isAircraft ? (seat % 2 === 0 ? -0.28 : 0.28) : seat % 2 === 0 ? -0.36 : 0.36;
      const seatLocalY = car.isAircraft ? 0.55 : 0.34;
      const seatLocalZ = car.isAircraft ? (seat >= 2 ? -0.35 : 0.25) : seat >= 2 ? -0.78 : 0.08;
      const cosY = Math.cos(cyaw), sinY = Math.sin(cyaw);
      const seatX = cx + seatLocalX * cosY + seatLocalZ * sinY;
      const seatY = cy + seatLocalY;
      const seatZ = cz - seatLocalX * sinY + seatLocalZ * cosY;

      rig.visible = isActive();
      if (sharedVehicle) {
        seatLocalPos(sharedVehicle,seat,rig.position);
        // seatLocalPos is the eye anchor. The seated rig starts below its hips.
        rig.position.y -= .96;
        sharedVehicle.root.localToWorld(rig.position);
      } else rig.position.set(seatX, seatY, seatZ);
      rig.rotation.y = cyaw;

      if (remote.tag) {
        remote.tag.visible = rig.visible;
        remote.tag.position.set(cx, cy + 2.35, cz);
      }

      if (limbs) {
        limbs.tpHip.scale.y = 0.88;
        limbs.tpHip.position.y = 0.56;
        limbs.tpLegL.rotation.x = -1.25;
        limbs.tpLegR.rotation.x = -1.25;
        limbs.tpKneeL.rotation.x = 1.25;
        limbs.tpKneeR.rotation.x = 1.25;
        limbs.tpArmL.rotation.x = -0.85;
        limbs.tpArmR.rotation.x = -0.85;
      }
      continue;
    }

    // Not in a vehicle: immediately clean up any proxy vehicle
    if (remote.proxyCar || (remote.hiddenCarIdx !== undefined && remote.hiddenCarIdx >= 0)) {
      disposeProxyCar(remote);
    }

    rig.position.set(x, y, z);
    rig.rotation.y = yaw;
    rig.visible = isActive();
    if (remote.tag) {
      remote.tag.visible = rig.visible;
      remote.tag.position.set(x, y + 2.15, z);
    }

    if (!limbs) continue;
    if (remote.moving) {
      remote.walkPhase = (remote.walkPhase || 0) + dt * (remote.sprinting ? 15 : 9);
      const s = Math.sin(remote.walkPhase);
      limbs.tpLegL.rotation.x = s * 0.55; limbs.tpLegR.rotation.x = -s * 0.55;
      limbs.tpKneeL.rotation.x = Math.max(0, -s * 0.3); limbs.tpKneeR.rotation.x = Math.max(0, s * 0.3);
      limbs.tpArmL.rotation.x = -s * 0.45; limbs.tpArmR.rotation.x = s * 0.45;
    } else {
      limbs.tpLegL.rotation.x = 0; limbs.tpLegR.rotation.x = 0;
      limbs.tpKneeL.rotation.x = 0; limbs.tpKneeR.rotation.x = 0;
      limbs.tpArmL.rotation.x = 0; limbs.tpArmR.rotation.x = 0;
    }
    limbs.tpHip.scale.y = remote.crouching ? 0.72 : 1;
    limbs.tpHip.position.y = remote.crouching ? 0.65 : 0.90;

    if (remote.weaponId !== remote.weapon) {
      remote.weaponId = remote.weapon;
      if (remote.weaponMount) {
        remote.limbs.tpElbowR.remove(remote.weaponMount);
        freeGeo(remote.weaponMount);
        remote.weaponMount = null;
      }
      if (remote.weapon && remote.weapon !== 'fists') {
        const wm = buildRightWeaponMesh(remote.weapon);
        wm.position.set(0, -0.26, 0.05);
        wm.rotation.x = Math.PI / 2;
        remote.limbs.tpElbowR.add(wm);
        remote.weaponMount = wm;
      }
    }
    if(remote.weapon==='relay')limbs.tpArmR.rotation.x=1.42;
    if(remote.vault){limbs.tpLegR.rotation.x=1.15;limbs.tpKneeR.rotation.x=1.32;limbs.tpArmL.rotation.x=1.51;}
    if (remote.attacking) limbs.tpArmR.rotation.x = remote.weapon==='relay'?1.62:-1.3;
    else if (remote.weapon === 'hotdog_shooter') limbs.tpArmR.rotation.x = -1.48;
  }
  updatePlayerTargetHud();
}

function ensurePlayerTargetHud() {
  if (playerTargetCard) return;
  playerTargetCard = document.createElement('div');
  playerTargetCard.id = 'mp-player-target';
  playerTargetCard.style.cssText = 'position:fixed;left:50%;top:calc(50% + 34px);transform:translateX(-50%);z-index:28;display:none;pointer-events:none;min-width:170px;padding:8px 11px;border:1px solid rgba(245,158,11,.75);background:rgba(8,11,17,.88);box-shadow:0 6px 20px rgba(0,0,0,.45);color:#fff;font:700 11px Rajdhani,Inter,sans-serif;letter-spacing:.08em;text-transform:uppercase';
  playerTargetName = document.createElement('div');
  playerTargetName.style.cssText = 'color:#fcd34d;margin-bottom:5px;text-align:center';
  playerTargetCard.appendChild(playerTargetName);
  const track = document.createElement('div');
  track.style.cssText = 'height:5px;background:rgba(255,255,255,.16);overflow:hidden';
  playerTargetHealthFill = document.createElement('div');
  playerTargetHealthFill.style.cssText = 'height:100%;background:#34d399;transition:width .12s linear';
  track.appendChild(playerTargetHealthFill);
  playerTargetCard.appendChild(track);
  playerTargetHealth = document.createElement('div');
  playerTargetHealth.style.cssText = 'margin-top:4px;color:#cbd5e1;text-align:center;font-size:10px';
  playerTargetCard.appendChild(playerTargetHealth);
  document.body.appendChild(playerTargetCard);
}

function updatePlayerTargetHud() {
  if (!isActive()) {
    if (playerTargetCard) playerTargetCard.style.display = 'none';
    return;
  }
  ensurePlayerTargetHud();
  if (gameState.screen !== 'playing' || gameState.weaponWheelOpen || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen) {
    playerTargetCard.style.display = 'none';
    return;
  }
  camera.updateMatrixWorld();
  camera.getWorldPosition(targetRayOrigin);
  camera.getWorldDirection(targetRayDirection);
  let closest = null;
  let closestDistance = 70;
  for (const [id, remote] of multiplayer.remotePlayers) {
    if (id === multiplayer.localId || !remote.rig?.visible) continue;
    targetCenter.set(remote.renderX ?? remote.x ?? 0, (remote.renderY ?? remote.y ?? 0) + (remote.inCar ? 1.15 : 0.95), remote.renderZ ?? remote.z ?? 0);
    targetOffset.subVectors(targetCenter, targetRayOrigin);
    const along = targetOffset.dot(targetRayDirection);
    if (along <= 0 || along >= closestDistance) continue;
    const perpendicularSq = targetOffset.lengthSq() - along * along;
    const radius = remote.inCar ? 1.45 : 0.62;
    if (perpendicularSq > radius * radius) continue;
    closestDistance = along;
    closest = remote;
  }
  if (!closest) {
    playerTargetCard.style.display = 'none';
    return;
  }
  const maxHp = Math.max(1, Number(closest.maxHp) || 100);
  const hp = Math.max(0, Math.min(maxHp, Number(closest.hp) || 0));
  playerTargetName.textContent = closest.name || 'PLAYER';
  playerTargetHealth.textContent = `HEALTH ${Math.ceil(hp)} / ${maxHp}`;
  playerTargetHealthFill.style.width = `${(hp / maxHp) * 100}%`;
  playerTargetHealthFill.style.background = hp / maxHp < 0.3 ? '#fb7185' : hp / maxHp < 0.6 ? '#fbbf24' : '#34d399';
  playerTargetCard.style.display = 'block';
}

const F_SLEEP = 1, F_HOSTILE = 2, F_MOVING = 4, F_FLEE = 8, F_STUN = 16, F_PICKED = 32, F_SEARCH = 64;
function npcFlags(n) {
  return (n.asleep ? F_SLEEP : 0) | (n.hostile ? F_HOSTILE : 0) | (n.moving ? F_MOVING : 0) |
    ((n.fleeTimer || 0) > 0 ? F_FLEE : 0) | ((n.stunTimer || 0) > 0 ? F_STUN : 0) |
    (n.picked ? F_PICKED : 0) | (n.alertState === 'searching' ? F_SEARCH : 0);
}
function npcFullRow(n) {
  return {
    id: n.id, name: n.name, line: n.line, role: n.role, aggro: n.aggro, clanId: n.clanId,
    homeX: n.homeX, homeZ: n.homeZ, shirt: n.shirt, pants: n.pants, bandana: n.bandana,
    age: n.age, skin: n.skin, hair: n.hair, scale: n.scale,
    gtFestival: n.gtFestival, gtLook: n.gtLook, gtHat: n.gtHat, gtSkirt: n.gtSkirt, gtSash: n.gtSash, gtRole: n.gtRole,
    x: r2(n.x), z: r2(n.z), yaw: r3(n.yaw), hp: Math.round(n.hp), maxHp: n.maxHp,
    asleep: !!n.asleep, sleepTimer: r2(n.sleepTimer || 0), hostile: !!n.hostile, alertState: n.alertState,
    picked: !!n.picked, pickCool: r2(n.pickCool || 0), wallet: n.wallet || 0, fleeTimer: r2(n.fleeTimer || 0),
  };
}
function applyNpcFull(row) {
  const n = npcs[row.id];
  if (!n) return;
  Object.assign(n, row);
  if (n.mesh) { worldRoot.remove(n.mesh); freeGeo(n.mesh); n.mesh = null; n.spawned = false; n.queued = false; }
  if (n.sleepZGroup) { worldRoot.remove(n.sleepZGroup); freeGeo(n.sleepZGroup); n.sleepZGroup = null; }
}
function buildDigest() {
  const destroyedCrates = [], destroyedBarrels = [], takenPickups = [];
  digestBaseline.crates.forEach(id => { if (!smashableCrates.some(c => c.netId === id)) destroyedCrates.push(id); });
  digestBaseline.barrels.forEach(id => { if (!hazardBarrels.some(b => b.netId === id)) destroyedBarrels.push(id); });
  digestBaseline.pickups.forEach(id => { if (!worldPickups.some(p => p.netId === id)) takenPickups.push(id); });
  const dynamicPickups = worldPickups.filter(p => !digestBaseline.pickups.includes(p.netId))
    .map(p => ({ netId: p.netId, type: p.type, id: p.id, x: r2(p.x), y: r2(p.y), z: r2(p.z) }));
  return {
    lobby: {...settings},
    v: multiplayer.worldVersion, seq: getNetSeq(),
    heat: r2(AO.heat), lead: r2(hooks.mpFestivalLead()), jobs:hooks.packJobs?.(),
    npcsFull: npcs.map(npcFullRow),
    crates: destroyedCrates, barrels: destroyedBarrels, pickupsTaken: takenPickups, pickups: dynamicPickups,
    lamps: lampPosts.map((lp, i) => [i, lp.state, r3(lp.fallYaw || 0), r3(lp.fallAngle || 0), r2(lp.respawnTimer || 0)]),
    manholes: manholeOpen.map(Boolean),
    gate: !!aura.estates?.gate.open,
    banks: aura.estates?.bankState(),
    safes: (aura.estates?.houses || []).map(h => !!h.taken),
    projectiles: hooks.projectileRows?.(),
    traffic: vehicles.map(v => !!v.isTraffic),
    owners: Array.from(multiplayer.carOwners.entries()),
    order: multiplayer.playerOrder.slice(), hostId: multiplayer.hostId,
    cops: AO.cops.map(c => [c.netId, r2(c.x), r2(c.z), r2(c.mesh.position.y), Math.round(c.hp)]),
    pcars: AO.cars.map(c => [c.netId, r2(c.x), r2(c.z), r2(c.mesh.position.y), r3(c.yaw), r2(c.sp)]),
    rats: rats.map((r, i) => [i, r2(r.x), r2(r.z), r.dead ? 1 : 0]),
    jet: multiplayer.remoteJet || hooks.mpJetDigest(),
    players: Array.from(multiplayer.remotePlayers.entries()).map(([id, r]) => [id, {
      x: r.x, y: r.y, z: r.z, vx: r.vx || 0, vy: r.vy || 0, vz: r.vz || 0,
      yaw: r.yaw, pitch: r.pitch, crouching: r.crouching, inCar: r.inCar,
      style: r.style, carIdx: r.carIdx, carSeat: r.carSeat, car: r.car || null, weapon: r.weapon, hp: r.hp, moving: r.moving,
      bodyColor: r.bodyColor, accentColor: r.accentColor, name: r.name,
    }]),
  };
}
const digestBaseline = { crates: [], barrels: [], pickups: [], captured: false };
function captureBaseline() {
  if (digestBaseline.captured) return;
  digestBaseline.crates = smashableCrates.map(c => c.netId);
  digestBaseline.barrels = hazardBarrels.map(b => b.netId);
  digestBaseline.pickups = worldPickups.map(p => p.netId);
  digestBaseline.captured = true;
}
function applyLampRow([i, state, yaw, angle, timer]) {
  const lp = lampPosts[i];
  if (!lp) return;
  if (state === 'standing') {
    lp.state = 'standing'; lp.fallAngle = 0; lp.fallVel = 0;
    lp.pivot.rotation.set(0, 0, 0);
    restoreLamppostVisuals(lp);
    lp.boxRef.minY = lp.baseY; lp.boxRef.maxY = lp.baseY + 4.42;
  } else {
    if (lp.state === 'standing') knockOverLamppostBase(lp, yaw, 6);
    lp.state = state; lp.fallYaw = yaw; lp.fallAngle = angle; lp.respawnTimer = timer;
    lp.pivot.rotation.order = 'YXZ'; lp.pivot.rotation.y = yaw; lp.pivot.rotation.x = angle;
  }
}
function applyDigest(d, { fullReset = false } = {}) {
  if (!d) return;
  captureBaseline();
  multiplayer.worldVersion = d.v || 0;
  lastStreamVersion = multiplayer.worldVersion;
  setNetSeq(d.seq || 0);
  AO.heat = d.heat || 0;
  hooks.mpSetFestivalLead(d.lead);hooks.receiveJobs?.(d.jobs);
  if (fullReset) {
    hooks.restoreProjectiles?.(d.projectiles);
    (d.npcsFull || []).forEach(applyNpcFull);
    npcBuf.clear();
  } else {
    (d.npcsFull || []).forEach(row => {
      const n = npcs[row.id];
      if (!n) return;
      n.hp = row.hp; n.maxHp = row.maxHp;
      n.asleep = row.asleep; n.sleepTimer = row.sleepTimer;
      n.hostile = row.hostile; n.alertState = row.alertState;
      n.picked = row.picked; n.pickCool = row.pickCool;
      n.wallet = row.wallet; n.fleeTimer = row.fleeTimer;
    });
  }
  (d.crates || []).forEach(id => { const rec = smashableCrates.find(c => c.netId === id); if (rec) destroyCrate(rec, false); });
  (d.barrels || []).forEach(id => { const rec = hazardBarrels.find(b => b.netId === id); if (rec) destroyBarrel(rec); });
  (d.pickupsTaken || []).forEach(id => removePickupByNetId(id));
  (d.pickups || []).forEach(p => { if (!worldPickups.some(q => q.netId === p.netId)) spawnWorldPickup(p.type, p.id, p.x, p.y, p.z, { netId: p.netId }); });
  (d.lamps || []).forEach(applyLampRow);
  (d.manholes || []).forEach((open, i) => { manholeOpen[i] = !!open; });
  if (aura.estates) {
    aura.estates.syncBanks(d.banks);
    if (d.gate) aura.estates.applyGate(true);
    (d.safes || []).forEach((taken, i) => { if (taken) aura.estates.applySafe(i); });
  }
  (d.traffic || []).forEach((flag, i) => { if (vehicles[i]) vehicles[i].isTraffic = !!flag; });
  multiplayer.carOwners = new Map(d.owners || []);
  if (Array.isArray(d.order)) multiplayer.playerOrder = d.order;
  if (d.hostId) multiplayer.hostId = d.hostId;
  seedCopBuffers(d.cops || [], d.pcars || []);
  (d.rats || []).forEach(([i, x, z, dead]) => { const r = rats[i]; if (r) { r.x = x; r.z = z; r.dead = !!dead; r.mesh.visible = !dead; } });
  if (d.jet && d.jet.owner && d.jet.owner !== multiplayer.localId && (d.jet.flying || d.jet.dead)) multiplayer.remoteJet = d.jet;
  else multiplayer.remoteJet = null;
  (d.players || []).forEach(([id, s]) => { if (id !== multiplayer.localId) feedRemoteState(id, s); });
  updateLobbyPlayersUI();
}
function pushBuf(map, key, point) {
  const now = performance.now();
  let b = map.get(key);
  if (!b) {
    b = { p0: point, p1: point, t0: now - 1, t1: now };
    map.set(key, b);
  } else {
    const dist = Math.hypot((point.x ?? 0) - (b.p1.x ?? 0), (point.z ?? 0) - (b.p1.z ?? 0));
    if (dist > TELEPORT_SNAP_DIST) {
      b.p0 = point;
      b.p1 = point;
      b.t0 = now - 1;
      b.t1 = now;
    } else {
      b.p0 = b.p1;
      b.p1 = point;
      b.t0 = b.t1;
      b.t1 = now;
    }
  }
  return b;
}
function sampleBuf(b, renderT) {
  if (!b) return null;
  const span = Math.max(1, b.t1 - b.t0);
  const rawT = (renderT - b.t0) / span;
  const maxT = 1 + MAX_EXTRAP_MS / span;
  const t = Math.max(0, Math.min(maxT, rawT));
  return {
    x: b.p0.x + (b.p1.x - b.p0.x) * t,
    y: (b.p0.y ?? 0) + ((b.p1.y ?? 0) - (b.p0.y ?? 0)) * t,
    z: b.p0.z + (b.p1.z - b.p0.z) * t,
    yaw: lerpAngle(b.p0.yaw ?? 0, b.p1.yaw ?? 0, Math.min(1, t)),
    t,
  };
}
function applyWorldStream(s) {
  receiveSnapshot(s.match);
  for (const row of s.planes || []) hooks.syncPlane?.(row);
  hooks.syncFlightTime?.(s.flightTime);
  AO.heat = s.heat || 0;
  hooks.mpSetFestivalLead(s.lead);hooks.receiveJobs?.(s.jobs);
  if (s.v !== lastStreamVersion && performance.now() - multiplayer.lastDigestReq > 1500) {
    multiplayer.lastDigestReq = performance.now();
    sendHost({ type: 'digest_req' });
  }
  lastStreamVersion = s.v;
  for (const row of s.npcs || []) {
    const [id, x, z, yaw, hp, walk, flags, punch, side] = row;
    const n = npcs[id];
    if (!n) continue;
    pushBuf(npcBuf, id, { x, z, yaw });
    n.hp = hp;
    n.asleep = !!(flags & F_SLEEP); n.hostile = !!(flags & F_HOSTILE); n.moving = !!(flags & F_MOVING);
    n.fleeTimer = (flags & F_FLEE) ? Math.max(n.fleeTimer || 0, 0.3) : 0;
    n.stunTimer = (flags & F_STUN) ? Math.max(n.stunTimer || 0, 0.2) : 0;
    n.picked = !!(flags & F_PICKED);
    n.alertState = (flags & F_HOSTILE) ? 'chasing' : (flags & F_SEARCH) ? 'searching' : 'patrol';
    n.walkCycle = walk; n.punchTimer = punch; n.punchSide = side;
  }
  for (const row of s.cars || []) {
    const [i, x, y, z, yaw, speed, steer, gear, rpm, traffic, wreck, burning, hp] = row;
    const v = vehicles[i];
    if (!v) continue;
    v.isTraffic = !!traffic;
    if (wreck && !v.destroyed) explodeVehicle(v);
    if (burning && !v.onFire && !v.destroyed) igniteVehicle(v);
    if (Number.isFinite(hp)) v.hp = hp;

    const owner = multiplayer.carOwners.get(i);
    if (owner === multiplayer.localId) continue;

    pushBuf(carBuf, i, { x, y, z, yaw });
    v.speed = speed; v.steerAngle = steer; v.gearIndex = gear; v.rpm = rpm;
  }
  syncCopBuffers(s.cops || [], s.pcars || []);
  for (const [i, x, z, dead] of s.rats || []) {
    pushBuf(ratBuf, i, { x, z, yaw: 0 });
    const r = rats[i];
    if (r) { r.dead = !!dead; r.mesh.visible = !dead; }
  }
  const jet = s.jet;
  if (jet && jet.owner && jet.owner !== multiplayer.localId && (jet.flying || jet.dead)) {
    multiplayer.remoteJet = jet;
    const now = performance.now();
    const prev = multiplayer.remoteJetBuf ? multiplayer.remoteJetBuf.p1 : jet;
    multiplayer.remoteJetBuf = { p0: prev, p1: jet, t0: multiplayer.remoteJetBuf ? multiplayer.remoteJetBuf.t1 : now - 1, t1: now };
  } else {
    multiplayer.remoteJet = null;
    multiplayer.remoteJetBuf = null;
  }
}
function guestNpcFrame(dt, elapsed) {
  const renderT = performance.now() - INTERP_DELAY;
  const SPAWN = 82, DESPAWN = 130;
  for (const n of npcs) {
    const b = npcBuf.get(n.id);
    const pose = sampleBuf(b, renderT);
    if (pose) { n.x = pose.x; n.z = pose.z; n.yaw = pose.yaw; }
    const d = Math.hypot(n.x - player.x, n.z - player.z);
    if (!n.spawned && d < SPAWN && b) {
      n.mesh = buildNpcMeshRaw(n.shirt, n.pants, n.bandana, n);
      n.mesh.position.set(n.x, 0.18, n.z);
      n.mesh.rotation.y = n.yaw;
      worldRoot.add(n.mesh);
      n.spawned = true;
    } else if (n.spawned && d > DESPAWN) {
      worldRoot.remove(n.mesh); freeGeo(n.mesh); n.mesh = null; n.spawned = false;
      if (n.sleepZGroup) { worldRoot.remove(n.sleepZGroup); freeGeo(n.sleepZGroup); n.sleepZGroup = null; }
      continue;
    }
    if (!n.spawned || !n.mesh) continue;
    if (Math.abs(n.kvx || 0) + Math.abs(n.kvz || 0) > 0.05) {
      n.x += (n.kvx || 0) * dt; n.z += (n.kvz || 0) * dt;
      const dec = Math.exp(-7 * dt); n.kvx *= dec; n.kvz *= dec;
    }
    const u = n.mesh.userData;
    const floor=n.role==='maya' ? terrainH(n.x,n.z) : .18;
    if (n.role==='maya') n.y=floor;
    if (n.asleep) {
      n.mesh.position.set(n.x, floor+.16, n.z);
      n.mesh.rotation.order = 'YXZ';
      n.mesh.rotation.y = n.yaw; n.mesh.rotation.x = -Math.PI / 2; n.mesh.rotation.z = 0;
      u.legL.rotation.x = 0.08; u.legR.rotation.x = -0.06;
      u.armL.rotation.x = 0.15; u.armR.rotation.x = -0.15;
      if (!n.sleepZGroup) {
        n.sleepZGroup = buildSleepZzzGroup();
        worldRoot.add(n.sleepZGroup);
      }
      n.sleepZGroup.position.set(n.x, floor+.6 + Math.sin(elapsed * 2.4 + n.id) * 0.14, n.z);
      n.sleepZGroup.lookAt(scene.getObjectByProperty('type', 'PerspectiveCamera')?.position || n.mesh.position);
      continue;
    }
    if (n.sleepZGroup) { worldRoot.remove(n.sleepZGroup); freeGeo(n.sleepZGroup); n.sleepZGroup = null; }
    n.mesh.rotation.x = 0;
    if ((n.stunTimer || 0) > 0) {
      n.stunTimer -= dt;
      n.mesh.position.set(n.x, floor, n.z);
      n.mesh.rotation.y = n.yaw;
      n.mesh.rotation.z = Math.sin(elapsed * 24) * 0.22;
      continue;
    }
    n.mesh.rotation.z = 0;
    if ((n.punchTimer || 0) > 0) n.punchTimer -= dt;
    const fast = n.hostile || (n.fleeTimer || 0) > 0;
    if (n.moving) n.walkCycle += dt * (fast ? 12.5 : 7.5);
    const sw = n.moving ? Math.sin(n.walkCycle) * (fast ? 0.78 : 0.52) : 0;
    u.legL.rotation.x = sw; u.legR.rotation.x = -sw;
    u.armL.rotation.x = -sw * 0.75; u.armR.rotation.x = sw * 0.75;
    u.armL.rotation.z = 0; u.armR.rotation.z = 0; u.torso.rotation.y = 0;
    if ((n.punchTimer || 0) > 0) {
      // Same corrected punch as npcs.js: delta from the post-walk pose, negative
      // X = forward, blends back to walk as k -> 0.
      const pProg = Math.min(1, Math.max(0, 1 - n.punchTimer / 0.34));
      const k = Math.sin(pProg * Math.PI);
      if (n.punchSide === 0) { u.armR.rotation.x += 1.5 * k; u.armR.rotation.z -= 0.35 * k; u.torso.rotation.y += 0.32 * k; }
      else { u.armL.rotation.x += 1.5 * k; u.armL.rotation.z += 0.35 * k; u.torso.rotation.y -= 0.32 * k; }
    }
    if (n.role==='maya') {n.punchDuration=.68;poseSpear(n);}
    n.mesh.position.set(n.x, floor, n.z);
    n.mesh.rotation.y = n.yaw+(n.role==='maya'?Math.PI:0);
  }
}
function seedCopBuffers(cops, pcars) {
  for (const rc of remoteCops.values()) { worldRoot.remove(rc.mesh); freeGeo(rc.mesh); }
  remoteCops.clear();
  for (const rc of remotePcars.values()) { worldRoot.remove(rc.mesh); freeGeo(rc.mesh); }
  remotePcars.clear();
  syncCopBuffers(cops, pcars);
}
function syncCopBuffers(cops, pcars) {
  const seenC = new Set(), seenP = new Set();
  for (const [netId, x, z, y, hp] of cops) {
    seenC.add(netId);
    let rc = remoteCops.get(netId);
    if (!rc) {
      const mesh = buildCopMesh();
      worldRoot.add(mesh);
      rc = { mesh, buf: null };
      remoteCops.set(netId, rc);
    }
    rc.hp = hp;
    pushRecordBuf(rc, { x, z, y, yaw: 0 });
  }
  for (const [netId, rc] of remoteCops) if (!seenC.has(netId)) { worldRoot.remove(rc.mesh); freeGeo(rc.mesh); remoteCops.delete(netId); }
  for (const [netId, x, z, y, yaw, sp] of pcars) {
    seenP.add(netId);
    let rc = remotePcars.get(netId);
    if (!rc) {
      const { group, lr, lb } = buildCopCarMesh();
      worldRoot.add(group);
      rc = { mesh: group, lr, lb, buf: null };
      remotePcars.set(netId, rc);
    }
    rc.sp = sp;
    pushRecordBuf(rc, { x, z, y, yaw });
  }
  for (const [netId, rc] of remotePcars) if (!seenP.has(netId)) { worldRoot.remove(rc.mesh); freeGeo(rc.mesh); remotePcars.delete(netId); }
}
function pushRecordBuf(rc, point) {
  const now = performance.now();
  if (!rc.buf) rc.buf = { p0: point, p1: point, t0: now - 1, t1: now };
  else { rc.buf.p0 = rc.buf.p1; rc.buf.p1 = point; rc.buf.t0 = rc.buf.t1; rc.buf.t1 = now; }
}
function guestCopFrame(dt, t) {
  const renderT = performance.now() - INTERP_DELAY;
  for (const rc of remoteCops.values()) {
    const p = sampleBuf(rc.buf, renderT);
    if (!p) continue;
    rc.mesh.position.set(p.x, p.y, p.z);
    const dx = player.x - p.x, dz = player.z - p.z;
    rc.mesh.rotation.y = Math.atan2(dx, dz);
  }
  for (const rc of remotePcars.values()) {
    const p = sampleBuf(rc.buf, renderT);
    if (!p) continue;
    rc.mesh.position.set(p.x, p.y + 0.02, p.z);
    rc.mesh.rotation.y = p.yaw;
    const fl = Math.sin(t * 14) > 0;
    rc.lr.visible = fl; rc.lb.visible = !fl;
  }
}
function guestRatFrame(dt, t) {
  const renderT = performance.now() - INTERP_DELAY;
  for (const [i, b] of ratBuf) {
    const r = rats[i];
    if (!r) continue;
    const p = sampleBuf(b, renderT);
    if (p) { r.x = p.x; r.z = p.z; }
    r.mesh.visible = !r.dead;
    if (!r.dead) r.mesh.position.set(r.x, -9 + .1 + Math.abs(Math.sin(t * 14 + r.ph)) * .04, r.z);
  }
}
export function updateRemoteWorld(dt, elapsed) {
  if (!isGuest()) return;
  const renderT = performance.now() - INTERP_DELAY;
  for (const [i, b] of carBuf) {
    const owner = multiplayer.carOwners.get(i);
    if (owner === multiplayer.localId) continue;
    const driver = multiplayer.remotePlayers.get(owner);
    if (driver?.inCar && driver.carSeat === 0 && driver.carIdx === i) continue;
    const v = vehicles[i];
    if (!v) continue;
    const p = sampleBuf(b, renderT);
    if (!p) continue;
    v.x = p.x; v.y = p.y; v.z = p.z; v.yaw = p.yaw;
    v.root.position.set(v.x, v.y, v.z);
    v.root.rotation.y = v.yaw;
    if (v.wheelPivots) { v.wheelPivots[0].rotation.y = v.steerAngle || 0; v.wheelPivots[1].rotation.y = v.steerAngle || 0; }
    if (!v.isTraffic && v.wheelSpinners) v.wheelSpinners.forEach(ws => { ws.rotation.x += ((v.speed || 0) * dt) / 0.38; });
  }
  const jb = multiplayer.remoteJetBuf;
  if (jb) {
    const t = jb.t1 > jb.t0 ? Math.max(0, Math.min(1.5, (renderT - jb.t0) / (jb.t1 - jb.t0))) : 1;
    const a = jb.p0, c = jb.p1;
    const qa = _jqa.set(a.qx, a.qy, a.qz, a.qw);
    const qc = _jqc.set(c.qx, c.qy, c.qz, c.qw);
    qa.slerp(qc, Math.min(1, t));
    hooks.mpJetApplyRemote({
      x: a.x + (c.x - a.x) * t, y: a.y + (c.y - a.y) * t, z: a.z + (c.z - a.z) * t,
      qx: qa.x, qy: qa.y, qz: qa.z, qw: qa.w,
      speed: c.speed, throttle: c.throttle, ground: c.ground, dead: c.dead, nukes: c.nukes, ab: c.ab,
      roll: c.roll, pitch: c.pitch, yaw: c.yaw, agl: c.agl, gold: c.gold,
    });
  } else {
    hooks.mpJetApplyRemote(null);
  }
}

export function updateMultiplayer(dt, elapsed = performance.now() * 0.001) {
  const now = performance.now();
  sendMultiplayerState(now);
  updateRemotePlayers(dt);
  updateRemoteWorld(dt, elapsed);
  checkPeerTimeouts(now);
}

function applyWorldEvent(ev) {
  if (ev.t?.startsWith('arena_')) return matchEvent(ev);
  const me = multiplayer.localId;
  switch (ev.t) {
    case 'missile_impact':
      if (ev.by !== me) hooks.remoteMissileImpact?.(ev);
      break;
    case 'rocket':
      if (ev.by !== me) spawnRocket(ev);
      break;
    case 'rocket_impact':
      if (isGuest()) rocketImpact(ev);
      break;
    case 'wiener':
      if (ev.by !== me) spawnNetWiener(ev.x, ev.y, ev.z, ev.vx, ev.vy, ev.vz, ev.by, ev.kind || 'wiener', ev.fuse, ev.weaponId, ev.damage, ev.life);
      break;
    case 'car_impact': {
      const v = vehicles[ev.idx];
      if (v) {
        const owner = multiplayer.carOwners.get(ev.idx);
        if (!owner || owner === me || (gameState.inCar && gameState.activeCarIndex === ev.idx)) {
          v.velX = (v.velX || 0) + ev.ix;
          v.velZ = (v.velZ || 0) + ev.iz;
          v.yaw = (v.yaw || 0) + ev.iyaw;
          const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
          v.speed = v.velX * fx + v.velZ * fz;
        }
      }
      break;
    }
    case 'crate_hit': {
      if (!isHost()) break;
      const rec = smashableCrates.find(c => c.netId === ev.netId);
      if (!rec) break;
      rec.hp -= ev.a;
      if (rec.hp <= 0) {
        const lootRec = destroyCrate(rec, true);
        const dead = { t: 'crate_dead', netId: rec.netId, x: rec.x, y: rec.y, z: rec.z, by: ev.by,
          loot: lootRec ? { netId: lootRec.netId, type: lootRec.type, id: lootRec.id, x: lootRec.x, y: lootRec.y, z: lootRec.z } : null };
        applyWorldEvent(dead);
        broadcast({ type: 'wevt', ev: dead });
        multiplayer.worldVersion++;
      }
      break;
    }
    case 'crate_dead': {
      const rec = smashableCrates.find(c => c.netId === ev.netId);
      if (rec) {
        destroyCrate(rec, false);
        sfx.smash({ x: ev.x, y: ev.y + 0.55, z: ev.z });
        spawnParticles(ev.x, ev.y + 0.55, ev.z, 0x92400e, 14, 6.5);
      }
      if (ev.loot && !worldPickups.some(p => p.netId === ev.loot.netId)) {
        spawnWorldPickup(ev.loot.type, ev.loot.id, ev.loot.x, ev.loot.y, ev.loot.z, { netId: ev.loot.netId });
      }
      break;
    }
    case 'barrel_hit': {
      if (!isHost()) break;
      const rec = hazardBarrels.find(b => b.netId === ev.netId);
      if (!rec) break;
      rec.hp -= ev.a;
      if (rec.hp <= 0) {
        destroyBarrel(rec);
        const dead = { t: 'barrel_dead', netId: rec.netId, x: rec.x, y: rec.y, z: rec.z, by: ev.by };
        applyWorldEvent(dead);
        broadcast({ type: 'wevt', ev: dead });
        multiplayer.worldVersion++;
      }
      break;
    }
    case 'barrel_dead': {
      const rec = hazardBarrels.find(b => b.netId === ev.netId);
      if (rec) {
        destroyBarrel(rec);
        sfx.explosion({ x: ev.x, y: ev.y + 0.6, z: ev.z });
        hooks.npcBlast?.({ x: ev.x, y: ev.y + 0.6, z: ev.z });
        spawnParticles(ev.x, ev.y + 0.6, ev.z, 0xf97316, 18, 8.5);
        if (Math.hypot(player.x - ev.x, player.z - ev.z) < 4.2) hooks.applyPlayerDamage(24, 'EXPLOSIVE BARREL');
      }
      break;
    }
    case 'lamp_hit': {
      const lp = lampPosts[ev.i];
      if (lp && lp.state === 'standing') {
        knockOverLamppostBase(lp, ev.yaw, ev.speed);
      }
      if (isHost() && ev.by !== me && ev.speed > 6) AO.heat = Math.min(5, AO.heat + 0.08);
      break;
    }
    case 'lamp_up': applyLampRow([ev.i, 'standing', 0, 0, 0]); break;
    case 'manhole': manholeOpen[ev.i] = true; break;
    case 'door': setDoorOpenRemote(ev.id, ev.open); break;
    case 'gate':
      if (aura.estates) aura.estates.applyGate(true);
      if (isHost() && ev.by !== me) AO.heat = Math.min(5, AO.heat + 0.35);
      break;
    case 'bank_sync':
      if (isGuest()) aura.estates?.syncBanks(ev.rows);
      break;
    case 'bank':
      aura.estates?.bankAction(ev.id,ev.action);
      break;
    case 'safe':
      if (aura.estates) aura.estates.applySafe(ev.i);
      if (isHost() && ev.by !== me) AO.heat = Math.min(5, AO.heat + 0.5);
      break;
    case 'pickup_spawn':
      if (!worldPickups.some(p => p.netId === ev.netId)) spawnWorldPickup(ev.type, ev.id, ev.x, ev.y, ev.z, { netId: ev.netId });
      break;
    case 'pickup_taken': {
      const rec = removePickupByNetId(ev.netId) || pendingPickups.get(ev.netId);
      pendingPickups.delete(ev.netId);
      if (rec && ev.by === me && isGuest()) { collectPickup(rec); }
      break;
    }
    case 'npc_looted': {
      const n = npcs[ev.id];
      if (!n) break;
      n.picked = true; n.pickCool = ev.cool;
      if (ev.by === me && isGuest() && ev.cash) {
        gameState.cash += ev.cash;
        let extra = '';
        if (ev.item) { addLeftItemToBag(ev.item, 1); extra = ' + ITEM'; }
        sfx.pickup(n);
        pushFeed(`PICKPOCKETED ${n.name}: +$${ev.cash}${extra}`, 'border-l-emerald-400');
        hooks.updateHUD();
      }
      break;
    }
    case 'npc_alert': {
      if (!isHost()) break;
      const n = npcs[ev.id];
      if (!n) break;
      n.picked = true; n.pickCool = 60;
      if (n.aggro === 'fighter' || n.aggro === 'clan' || n.aggro === 'thug') { n.hostile = true; n.alertState = 'chasing'; }
      else n.fleeTimer = 8;
      break;
    }
    case 'driver_eject': {
      const v = vehicles[ev.idx];
      if (v?.driver && ev.by !== multiplayer.localId) hooks.onVehicleEnter(v);
      break;
    }
    case 'car_seat_enter':
    case 'car_seat_exit':
    case 'car_seat_promote':
      applyRemoteCarSeatEvent(ev);
      break;
    case 'rat_dead': {
      const r = rats[ev.i];
      if (r && !r.dead) { r.dead = true; r.mesh.visible = false; spawnParticles(r.x, -9 + .3, r.z, 0x7c2d12, 6, 3); }
      break;
    }
    case 'nuke':
      if (ev.by !== me) hooks.mpSpawnBomb(ev.x, ev.y, ev.z, ev.vx, ev.vy, ev.vz);
      break;
    case 'jet_board':
      if (ev.by !== me) multiplayer.remoteJet = { owner: ev.by, flying: true, dead: false, x: -384, y: 39.6, z: -106, qx: 0, qy: 0.7071, qz: 0, qw: 0.7071, speed: 0, throttle: 0, ground: true, nukes: 4 };
      break;
    case 'jet_exit':
      if (ev.by !== me) {
        multiplayer.remoteJet = null; multiplayer.remoteJetBuf = null;
        if (ev.eject) spawnParticles(ev.x, ev.y, ev.z, 0xf97316, 12, 8);
        hooks.mpJetApplyRemote(null);
      }
      break;
    case 'jet_crash':
      if (ev.by !== me) {
        hooks.mpJetCrash?.(ev);
        multiplayer.remoteJetBuf = null;
        if (multiplayer.remoteJet) multiplayer.remoteJet.dead = true;
      }
      break;
    case 'player_died':
      if (ev.by !== me) pushFeed('A PLAYER WAS WASTED — WANTED LEVEL CLEARED', 'border-l-sky-400');
      break;
  }
}
function mpWorldEvent(ev) {
  if (!isActive()) return;
  ev.by = multiplayer.localId;
  if (ev.t === 'jet_xform') {
    const now = performance.now();
    if (isHost()) { multiplayer.remoteJet = null; return; }
    if (now - multiplayer.lastJetSend < CAR_MS) return;
    multiplayer.lastJetSend = now;
    sendHost({ type: 'wevt', ev });
    return;
  }
  if (isGuest() && ev.t === 'pickup_take' && ev.netId !== undefined) {
    const rec = worldPickups.find(p => p.netId === ev.netId);
    if (rec) pendingPickups.set(ev.netId, rec);
  }
  applyWorldEvent(ev);
  if (isHost()) {
    if (['crate_dead', 'barrel_dead', 'lamp_hit', 'lamp_up', 'manhole', 'gate', 'safe', 'pickup_spawn', 'pickup_taken', 'npc_looted', 'driver_eject', 'rat_dead', 'player_died'].includes(ev.t)) multiplayer.worldVersion++;
    broadcast({ type: 'wevt', ev });
  } else {
    sendHost({ type: 'wevt', ev });
  }
}
function hostReceiveEvent(id, ev) {
  ev.by = id;
  if (ev.t === 'rocket_impact' || ev.t === 'arena_reward' || ev.t === 'arena_restart') return;
  if (ev.t === 'arena_melee' || ev.t === 'arena_death') return matchEvent(ev);
  if (ev.t === 'rocket') {
    const shooter = multiplayer.remotePlayers.get(id);
    if (!shooter || !Number.isSafeInteger(ev.seq) ||
        ![ev.x,ev.y,ev.z,ev.vx,ev.vy,ev.vz].every(Number.isFinite) ||
        Math.abs(Math.hypot(ev.vx,ev.vy,ev.vz)-80) > .1 ||
        Math.hypot(ev.x-shooter.x,ev.y-shooter.y,ev.z-shooter.z) > 12) return;
  }
  switch (ev.t) {
    case 'npc_hit': {
      const n = npcs[ev.id];
      if (!n || n.asleep) return;
      if (n.hp - ev.a <= 0 && !n.picked) {
        const cash = lootFor(n, 0.5);
        n.picked = true; n.pickCool = 90;
        if (cash > 0) multiplayer.connections.get(id)?.send({ type: 'award', cash });
      }
      damageNpcBase(n, ev.a, ev.y);
      AO.heat = Math.min(5, AO.heat + (ev.a > 40 ? .45 : .25));
      AO.calm = 0;
      return;
    }
    case 'cop_hit': {
      const c = AO.cops.find(c => c.netId === ev.netId);
      if (c) hurtCop(c, ev.a, id);
      return;
    }
    case 'rat_hit': {
      const r = rats[ev.i];
      if (r && !r.dead) {
        killRat(r, id);
        const dead = { t: 'rat_dead', i: ev.i, by: id };
        broadcast({ type: 'wevt', ev: dead });
        multiplayer.worldVersion++;
      }
      return;
    }
    case 'loot_req': {
      const n = npcs[ev.id];
      if (!n || n.picked) return;
      n.picked = true; n.pickCool = 120;
      const cash = lootFor(n);
      const item = Math.random() < 0.22 ? (Math.random() < 0.5 ? 'soda' : 'medkit') : null;
      const lootEv = { t: 'npc_looted', id: n.id, cool: 120, by: id, cash, item };
      broadcast({ type: 'wevt', ev: lootEv });
      multiplayer.worldVersion++;
      return;
    }
    case 'pickup_take': {
      const rec = removePickupByNetId(ev.netId);
      if (!rec) return;
      const taken = { t: 'pickup_taken', netId: ev.netId, by: id };
      broadcast({ type: 'wevt', ev: taken });
      multiplayer.worldVersion++;
      return;
    }
    case 'pickup_drop': {
      if (ev.id === 'cash' || ev.type === 'money') return;
      const rec = spawnWorldPickup(ev.type, ev.id, ev.x, ev.y, ev.z);
      const spawnEv = { t: 'pickup_spawn', netId: rec.netId, type: ev.type, id: ev.id, x: ev.x, y: ev.y, z: ev.z, by: id };
      broadcast({ type: 'wevt', ev: spawnEv });
      multiplayer.worldVersion++;
      return;
    }
    case 'bank_sync': return;
    case 'safe_req': {
      const h = aura.estates?.houses[ev.i];
      if (!h || h.taken || (h.vault && !h.vault.open)) return;
      aura.estates.applySafe(ev.i);
      aura.estates.alertSecurity(h,id);
      multiplayer.connections.get(id)?.send({ type: 'award', cash: h.reward });
      const safeEv = { t: 'safe', i: ev.i, by: id };
      broadcast({ type: 'wevt', ev: safeEv });
      multiplayer.worldVersion++;
      return;
    }
    case 'crime': AO.heat = Math.min(5, AO.heat + (Number(ev.a) || 0)); AO.calm = 0; return;
    case 'died': {
      clearWantedLevel();
      const diedEv = { t: 'player_died', by: id };
      broadcast({ type: 'wevt', ev: diedEv });
      multiplayer.worldVersion++;
      return;
    }
    case 'mugged': {
      multiplayer.connections.get(ev.targetId)?.send({ type: 'mugged', amount: ev.amount, npcName: ev.npcName });
      return;
    }
    case 'jet_xform':
      multiplayer.remoteJet = { owner: id, flying: true, ...ev };
      return;
    case 'npc_alert':
      applyWorldEvent(ev);
      broadcast({ type: 'wevt', ev });
      return;
    case 'car_seat_enter':
    case 'car_seat_exit':
    case 'car_seat_promote': {
      const v = vehicles.find(car => car.uid === ev.car);
      const seat = Number(ev.seat);
      if (!v || !Number.isInteger(seat)) return;
      const idx = vehicles.indexOf(v);
      if (ev.t === 'car_seat_enter') {
        if (String(ev.id) !== id || seat < 0 || seat >= seatCapacity(v)) return;
        const occupant = v.occupants.find(entry => entry.seat === seat);
        const reservedBy = seatReservations.get(`${idx}:${seat}`);
        if ((occupant && occupant.id !== id) || (reservedBy && reservedBy !== id) || (seat === 0 && multiplayer.carOwners.get(idx) !== id)) return;
      } else if (ev.t === 'car_seat_exit') {
        if (String(ev.id) !== id || !v.occupants.some(entry => entry.id === id)) return;
      } else if (!v.occupants.some(entry => entry.id === ev.id && entry.seat > 0)) {
        return;
      }
      if (ev.t === 'car_seat_enter' && seatReservations.get(`${idx}:${seat}`) === id) {
        seatReservations.delete(`${idx}:${seat}`);
      }
      if (ev.t === 'car_seat_exit' && seatReservations.get(`${idx}:${seat}`) === id) {
        seatReservations.delete(`${idx}:${seat}`);
      }
      applyWorldEvent(ev);
      if (ev.t === 'car_seat_promote') {
        multiplayer.carOwners.set(idx, String(ev.id));
        broadcastLocks();
      }
      broadcast({ type: 'wevt', ev }, ev.t === 'car_seat_promote' ? null : id);
      return;
    }
    default:
      applyWorldEvent(ev);
      if (['missile_impact', 'rocket', 'wiener', 'nuke', 'jet_board', 'jet_exit', 'jet_crash', 'car_impact'].includes(ev.t)) {
        broadcast({ type: 'wevt', ev });
      } else {
        multiplayer.worldVersion++;
        broadcast({ type: 'wevt', ev });
      }
  }
}

function intersectRaySphere(rayO, rayD, center, radius) {
  _toCenter.subVectors(center, rayO);
  const b = _toCenter.dot(rayD);
  const c = _toCenter.lengthSq() - radius * radius;
  if (c > 0 && b < 0) return -1;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const t = b - Math.sqrt(disc);
  return t >= 0 ? t : 0;
}

function spawnShotVisual(origin, dir, weapon, hitDist) {
  const ox = origin[0] ?? origin.x ?? 0;
  const oy = origin[1] ?? origin.y ?? 1.4;
  const oz = origin[2] ?? origin.z ?? 0;
  const dx = dir[0] ?? dir.x ?? 0;
  const dy = dir[1] ?? dir.y ?? 0;
  const dz = dir[2] ?? dir.z ?? 1;

  const start = new THREE.Vector3(ox, oy, oz);
  const direction = new THREE.Vector3(dx, dy, dz).normalize();
  const dist = Math.max(1.5, Math.min(hitDist || 65, 160));
  const end = start.clone().addScaledVector(direction, dist);

  // Muzzle flash sphere + dynamic point light
  // NOTE: no dynamic PointLight here. Adding/removing a light changes the scene's light count,
  // which makes three.js relink every lit material (two full-scene recompiles per remote shot).
  const flashMat = new THREE.MeshBasicMaterial({
    color: 0xfef08a, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const flashMesh = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), flashMat);
  flashMesh.position.copy(start);
  scene.add(flashMesh);

  activeTracers.push({ mesh: flashMesh, light: null, age: 0, ttl: 0.075, baseIntensity: 0 });

  // Glowing bullet tracer line (routed through the shared pooled tracer — no
  // per-shot BufferGeometry/Line allocation).
  tracer(start.x, start.y, start.z, end.x, end.y, end.z);

  if (hitDist && hitDist > 0) {
    spawnParticles(end.x, end.y, end.z, 0xfbbf24, 6, 4.5);
  }
}

/**
 * Shooter-authoritative hit detection + remote tracer/muzzle flash broadcast.
 */
export function broadcastShoot(origin, dir, weapon = 'pistol') {
  if (!isActive() || !origin || !dir) return;

  _rayOrigin.set(origin.x ?? origin[0] ?? 0, origin.y ?? origin[1] ?? 1.4, origin.z ?? origin[2] ?? 0);
  _rayDir.set(dir.x ?? dir[0] ?? 0, dir.y ?? dir[1] ?? 0, dir.z ?? dir[2] ?? 1).normalize();

  const key = String(weapon || gameState.activeRightWeapon || 'pistol').toLowerCase();
  const stats = WEAPON_BALLISTICS[key] || WEAPON_BALLISTICS.pistol;
  const targets = getRemotePlayerTargets();
  const damageByTarget = new Map();
  let closestImpactDist = stats.range;

  // Shooter-authoritative ray/sphere intersection with 0.35m movement forgiveness
  for (let p = 0; p < stats.pellets; p++) {
    const pelletDir = _rayDir.clone();
    if (stats.spread > 0) {
      pelletDir.x += (Math.random() - 0.5) * stats.spread;
      pelletDir.y += (Math.random() - 0.5) * stats.spread;
      pelletDir.z += (Math.random() - 0.5) * stats.spread;
      pelletDir.normalize();
    }

    let bestTarget = null;
    let bestDist = stats.range;

    for (const target of targets) {
      const forgivingRadius = (target.radius || 0.45) + 0.35;
      const h = target.height || 1.8;
      const checkHeights = [0.35, h * 0.55, h * 0.88];

      for (const yOff of checkHeights) {
        _sphereCenter.set(target.pos.x, target.pos.y + yOff, target.pos.z);
        const tHit = intersectRaySphere(_rayOrigin, pelletDir, _sphereCenter, forgivingRadius);
        if (tHit >= 0 && tHit < bestDist) {
          bestDist = tHit;
          bestTarget = target;
        }
      }
    }

    if (bestTarget) {
      closestImpactDist = Math.min(closestImpactDist, bestDist);
      damageByTarget.set(bestTarget.id, (damageByTarget.get(bestTarget.id) || 0) + stats.damage);
      const hitPt = _rayOrigin.clone().addScaledVector(pelletDir, bestDist);
      spawnParticles(hitPt.x, hitPt.y, hitPt.z, 0xef4444, 7, 5.0);
    }
  }

  const attackerName = multiplayer.username || (isHost() ? 'HOST' : multiplayer.localId);

  // Dispatch authoritative hit messages for confirmed targets
  for (const [targetId, totalDamage] of damageByTarget) {
    const hitMsg = {
      type: 'hit',
      targetId,
      damage: totalDamage,
      amount: totalDamage,
      weapon: key,
      attackerName,
      source: attackerName,
    };
    if (isHost()) {
      multiplayer.connections.get(targetId)?.send(hitMsg);
    } else {
      sendHost(hitMsg);
    }
  }

  // Broadcast visual tracer & muzzle flash to all peers
  const shootPacket = {
    type: 'shoot',
    id: multiplayer.localId,
    origin: [r2(_rayOrigin.x), r2(_rayOrigin.y), r2(_rayOrigin.z)],
    dir: [r3(_rayDir.x), r3(_rayDir.y), r3(_rayDir.z)],
    weapon: key,
    hitDist: r2(closestImpactDist),
  };
  if (isHost()) {
    broadcast(shootPacket);
  } else {
    sendHost(shootPacket);
  }
}

function appendChatLine(sender, clean) {
  pushFeed(`${sender}: ${clean}`, 'border-l-amber-400');
  const chatBox = document.getElementById('mp-chat-messages');
  if (chatBox) {
    const line = document.createElement('div');
    line.textContent = `${sender}: ${clean}`;
    chatBox.appendChild(line);
    chatBox.scrollTop = chatBox.scrollHeight;
  }
}

export function broadcastChatMessage(text) {
  const clean = String(text || '').trim().slice(0, 160);
  if (!clean) return;
  const sender = multiplayer.username || (isHost() ? 'HOST' : multiplayer.localId);
  appendChatLine(sender, clean);
  if (!isActive()) return;
  const pkt = { type: 'chat', id: multiplayer.localId, name: sender, text: clean };
  if (isHost()) broadcast(pkt);
  else sendHost(pkt);
}

function mpHitPlayer(id, amount, source, attacker=multiplayer.localId) {
  if (settings.live && settings.mode==='zombies' && source!=='INFECTED') return;
  if (!isActive() || !id) return;
  const now = performance.now();
  if (now - (hitCooldown.get(id) || 0) < 450) return;
  hitCooldown.set(id, now);
  if (id === multiplayer.localId) {
    hooks.arenaAttacker?.(attacker);
    hooks.applyPlayerDamage(amount, source);
    return;
  }
  const pkt = { type: 'hit', attacker, targetId: id, damage: amount, amount, attackerName: source, source };
  if (isHost()) multiplayer.connections.get(id)?.send(pkt);
  else sendHost(pkt);
}
function mpVehicleImpact(targetCarIdx, impulseX, impulseZ, yawImpulse) {
  if (!isActive() || targetCarIdx < 0) return;
  const ev = {
    t: 'car_impact',
    idx: targetCarIdx,
    ix: r2(impulseX),
    iz: r2(impulseZ),
    iyaw: r3(yawImpulse),
    by: multiplayer.localId,
  };
  mpWorldEvent(ev);
}
function mpAward(id, cash, item) {
  if (!isActive()) return;
  if (id === multiplayer.localId) {
    gameState.cash += cash;
    if (item) addLeftItemToBag(item, 1);
    hooks.updateHUD();
    return;
  }
  if (isHost()) multiplayer.connections.get(id)?.send({ type: 'award', cash, item });
}

export function getRemotePlayerTargets() {
  const out = [];
  if (!isActive()) return out;
  for (const [id, r] of multiplayer.remotePlayers) {
    if (id === multiplayer.localId) continue;
    const rx = r.renderX ?? r.x ?? 0;
    const ry = r.renderY ?? r.y ?? 0.18;
    const rz = r.renderZ ?? r.z ?? 0;
    const inCar = !!r.inCar;
    const crouching = !!r.crouching;
    const height = inCar ? 1.45 : (crouching ? 1.25 : 1.85);
    const radius = inCar ? 1.15 : 0.45;
    out.push({
      id,
      name: r.name || (id === multiplayer.hostId ? 'HOST' : id),
      pos: new THREE.Vector3(rx, ry, rz),
      mesh: inCar && r.proxyCar ? r.proxyCar : (r.rig || null),
      radius,
      height,
      x: rx,
      y: ry,
      z: rz,
      yaw: r.renderYaw ?? r.yaw ?? 0,
      crouching,
      inCar,
      carY: ry,
      hp: r.hp ?? 100,
      weapon: r.weapon,
      attacking: !!r.attacking,
    });
  }
  return out;
}

function mpTargets() {
  return getRemotePlayerTargets();
}
function mpMeleeTargets() {
  if (!isGuest()) return [];
  const targets = [];
  for (const [netId, cop] of remoteCops) {
    if (cop.hp <= 0) continue;
    const { x, y, z } = cop.mesh.position;
    targets.push({ netId, x, y, z });
  }
  return targets;
}
function broadcastLocks() { broadcast({ type: 'locks', owners: Array.from(multiplayer.carOwners.entries()) }); }
function mpCarEnter(idx) {
  if (!isActive()) return true;
  const me = multiplayer.localId;
  if (isGuest()) {
    if (multiplayer.grantBypass === idx) { multiplayer.grantBypass = -1; return true; }
    sendHost({ type: 'car_req', idx });
    return false;
  }
  const owner = multiplayer.carOwners.get(idx);
  if (owner && owner !== me) { pushFeed('VEHICLE LOCKED BY ANOTHER PLAYER', 'border-l-rose-500'); return false; }
  multiplayer.carOwners.set(idx, me);
  broadcastLocks();
  const v = vehicles[idx];
  if (v && v.isTraffic) {
    v.isTraffic = false;
    broadcast({ type: 'wevt', ev: { t: 'driver_eject', idx, by: me } });
    multiplayer.worldVersion++;
  }
  return true;
}
function mpCarEnterSeat(idx, seat) {
  if (!isActive()) return true;
  const key = `${idx}:${seat}`;
  if (multiplayer.seatGrantBypass === key) {
    multiplayer.seatGrantBypass = '';
    return true;
  }
  if (isHost()) return !seatReservations.has(key);
  sendHost({ type: 'car_seat_req', idx, seat });
  return 'pending';
}
function mpCarExit(idx) {
  if (!isActive() || idx < 0) return;
  if (isHost()) {
    if (multiplayer.carOwners.get(idx) === multiplayer.localId) { multiplayer.carOwners.delete(idx); broadcastLocks(); }
  } else sendHost({ type: 'car_exit', idx });
}
function mpCarLocked(idx) {
  const owner = multiplayer.carOwners.get(idx);
  return !!owner && owner !== multiplayer.localId;
}
function mpCarOwner(idx) { return multiplayer.carOwners.get(idx) || null; }
function mpNpcLoot(n) {
  if (!isActive()) return 'local';
  if (isGuest()) { sendHost({ type: 'wevt', ev: { t: 'loot_req', id: n.id, by: multiplayer.localId } }); return 'pending'; }
  mpWorldEvent({ t: 'npc_looted', id: n.id, cool: 120, cash: 0 });
  return 'local';
}
function mpJetLocked() {
  const j = multiplayer.remoteJet;
  return !!(j && j.owner && j.owner !== multiplayer.localId && (j.flying || j.dead));
}
function mpJetRenderRemote() {
  const j = multiplayer.remoteJet;
  if (!j || j.owner === multiplayer.localId) return false;
  return hooks.mpJetApplyRemote(j);
}

function checkPeerTimeouts(now) {
  if (!isActive() || multiplayer.migrating || now<loadingUntil) return;
  if (isHost()) {
    for (const [id, remote] of multiplayer.remotePlayers) {
      if (remote.lastHeard && now - remote.lastHeard > PEER_STALE_MS) {
        try { multiplayer.connections.get(id)?.close(); } catch (_) {}
        guestDisconnected(id);
      }
    }
  } else if (isGuest() && multiplayer.lastHostHeard > 0) {
    if (now - multiplayer.lastHostHeard > PEER_STALE_MS) {
      handleHostDisconnected('Host disconnected (timed out)');
    }
  }
}

function attachHostConnection(conn) {
  const id = String(conn.peer || '').split('-').pop();
  if (!id || id === 'HOST') { conn.close(); return; }
  multiplayer.connections.set(id, conn);
  conn.on('data', data => hostData(id, data));
  conn.on('close', () => guestDisconnected(id));
  conn.on('error', () => guestDisconnected(id));
  conn.on('open', () => {
    if (!multiplayer.playerOrder.includes(id)) multiplayer.playerOrder.push(id);
    multiplayer.playerCount = 1 + multiplayer.connections.size;
    conn.send({
      type: 'welcome',
      playerId: id,
      hostId: multiplayer.localId,
      hostName: multiplayer.username,
      roomCode: multiplayer.roomCode,
      playerCount: multiplayer.playerCount,
      order: multiplayer.playerOrder.slice(),
      hostState: currentState(),
      carSeats: vehicleSeatRoster(),
      digest: buildDigest(),
    });
    broadcast({ type: 'roster', order: multiplayer.playerOrder.slice(), hostId: multiplayer.localId, playerCount: multiplayer.playerCount }, id);
    pushFeed(`PLAYER ${id} JOINED THE CITY`, 'border-l-emerald-400');
    updateHud();
    updateLobbyPlayersUI();
  });
}
function setupHostPeer(peer, onOpen) {
  peer.on('open', onOpen);
  peer.on('connection', conn => {
    if (multiplayer.peer !== peer) { conn.close(); return; }
    attachHostConnection(conn);
  });
  peer.on('disconnected', () => {
    if (multiplayer.peer === peer && !peer.destroyed) {
      try { peer.reconnect(); } catch (_) {}
    }
  });
}
export function mpStartHost(requestedUsername = '') {
  if (!window.Peer) { pushFeed('PEERJS COULD NOT LOAD', 'border-l-rose-500'); return false; }
  if (isActive()) mpResetConnectionState();
  captureBaseline();
  multiplayer.hostUsername = sanitizeUsername(requestedUsername || multiplayer.username, '');
  if (!multiplayer.hostUsername) {
    setConnectionStatus('ENTER A USERNAME BEFORE HOSTING', true);
    return false;
  }
  multiplayer.roomCode = multiplayer.hostUsername;
  multiplayer.mode = 'host';
  const usernameInput = document.getElementById('mp-username-input');
  if (usernameInput) {
    usernameInput.value = multiplayer.hostUsername;
    usernameInput.disabled = true;
  }
  multiplayer.localId = '1';
  multiplayer.hostId = '1';
  multiplayer.playerCount = 1;
  multiplayer.playerOrder = ['1'];
  setConnectionStatus('OPENING ROOM...');
  syncLobbyRoomCodeUI();
  updateLobbyPlayersUI();

  const peer = new Peer(peerIdForUsername(multiplayer.hostUsername), PEER_CONFIG);
  multiplayer.peer = peer;

  clearConnectTimer();
  multiplayer.connectTimer = setTimeout(() => {
    if (multiplayer.peer === peer && !peer.open) {
      setConnectionStatus('CONNECTION TIMED OUT', true);
      pushFeed('HOST CONNECTION TIMED OUT — COULD NOT REACH SIGNALING SERVER', 'border-l-rose-500');
      mpResetConnectionState();
      showLobbyStep('username');
    }
  }, CONNECT_TIMEOUT_MS);

  let registered = false;
  setupHostPeer(peer, () => {
    if (multiplayer.peer !== peer) return;
    registered = true;
    clearConnectTimer();
    startHeartbeatLoop();
    syncLobbyRoomCodeUI();
    setConnectionStatus(`HOST ${multiplayer.hostUsername} IS ONLINE`);
    updateHud();
    updateLobbyPlayersUI();
    pushFeed(`HOST ${multiplayer.hostUsername} IS ONLINE — FRIENDS CAN JOIN BY USERNAME.`, 'border-l-amber-400');
  });
  peer.on('error', err => {
    if (multiplayer.peer !== peer) return;
    // Signaling may drop while the WebRTC data channels are still healthy.
    // setupHostPeer reconnects on 'disconnected'.
    if (registered && err.type === 'network' && !peer.destroyed) {
      setConnectionStatus('RECONNECTING TO SIGNALING SERVER...');
      return;
    }
    clearConnectTimer();
    const message = err.type === 'unavailable-id'
      ? `USERNAME ${multiplayer.hostUsername} IS ALREADY HOSTING`
      : `ERROR: ${err.type || 'CONNECTION'}`;
    setConnectionStatus(message, true);
    pushFeed(`MULTIPLAYER ERROR: ${message}`, 'border-l-rose-500');
    mpResetConnectionState();
    showLobbyStep('username');
  });
  return true;
}
function guestDisconnected(id) {
  if (!multiplayer.connections.has(id) && !multiplayer.remotePlayers.has(id)) return;
  multiplayer.connections.delete(id);
  worldStreamState.delete(id);
  for (const [seatKey, reservedBy] of seatReservations) {
    if (reservedBy === id) seatReservations.delete(seatKey);
  }
  multiplayer.playerOrder = multiplayer.playerOrder.filter(p => p !== id);
  for (const [idx, owner] of multiplayer.carOwners) if (owner === id) multiplayer.carOwners.delete(idx);
  for (const [idx, v] of vehicles.entries()) {
    const occupant = v.occupants.find(entry => entry.id === id);
    if (!occupant) continue;
    const exitEvent = { t: 'car_seat_exit', car: v.uid, id, seat: occupant.seat, by: id };
    applyRemoteCarSeatEvent(exitEvent);
    broadcast({ type: 'wevt', ev: exitEvent });

  }
  if (multiplayer.remoteJet?.owner === id) { multiplayer.remoteJet = null; multiplayer.remoteJetBuf = null; }
  const remote = multiplayer.remotePlayers.get(id);
  disposeRemoteVisuals(remote);
  multiplayer.remotePlayers.delete(id);
  multiplayer.playerCount = 1 + multiplayer.connections.size;
  broadcast({ type: 'roster', order: multiplayer.playerOrder.slice(), hostId: multiplayer.localId, playerCount: multiplayer.playerCount });
  broadcastLocks();
  pushFeed(`PLAYER ${id} LEFT THE CITY`, 'border-l-slate-400');
  updateHud();
  updateLobbyPlayersUI();
}
function hostData(id, data) {
  if (!data || typeof data !== 'object') return;
  const remote = multiplayer.remotePlayers.get(id);
  if (remote) remote.lastHeard = performance.now();

  switch (data.type) {
    case 'hello': {
      if (data.s) feedRemoteState(id, data.s);
      else if (data.name) setRemotePlayerName(id, data.name);
      const rawGuest = multiplayer.remotePlayers.get(id);
      const { rig, limbs, tag, proxyCar, proxyCarKey, proxyCopLights, weaponMount, snapshots, carSnapshots, hiddenCarIdx, weaponId, walkPhase, renderX, renderY, renderZ, renderYaw, lastHeard, ...serializableGuest } = rawGuest || {};
      const guestName = serializableGuest.name || sanitizeUsername(data.name, id);
      broadcast({ type: 'pstate', id, s: { ...currentState(), ...serializableGuest, name: guestName } }, id);
      multiplayer.connections.get(id)?.send({
        type: 'welcome',
        playerId: id,
        hostId: multiplayer.localId,
        hostName: multiplayer.username,
        roomCode: multiplayer.roomCode,
        playerCount: multiplayer.playerCount,
        order: multiplayer.playerOrder.slice(),
        hostState: currentState(),
        carSeats: vehicleSeatRoster(),
        digest: buildDigest(),
      });
      updateLobbyPlayersUI();
      break;
    }
    case 'rejoin': {
      if (Array.isArray(data.order)) {
        for (const pid of data.order) if (!multiplayer.playerOrder.includes(pid)) multiplayer.playerOrder.push(pid);
      }
      if (!multiplayer.playerOrder.includes(multiplayer.localId)) multiplayer.playerOrder.unshift(multiplayer.localId);
      if (data.s?.carSeat === 0 && data.carIdx >= 0 && !multiplayer.carOwners.has(data.carIdx)) multiplayer.carOwners.set(data.carIdx, id);
      if (data.s) feedRemoteState(id, data.s);
      else if (data.name) setRemotePlayerName(id, data.name);
      multiplayer.playerCount = 1 + multiplayer.connections.size;
      multiplayer.connections.get(id)?.send({
        type: 'welcome',
        playerId: id,
        hostId: multiplayer.localId,
        hostName: multiplayer.username,
        roomCode: multiplayer.roomCode,
        playerCount: multiplayer.playerCount,
        order: multiplayer.playerOrder.slice(),
        hostState: currentState(),
        carSeats: vehicleSeatRoster(),
        digest: buildDigest(),
      });
      broadcast({ type: 'roster', order: multiplayer.playerOrder.slice(), hostId: multiplayer.localId, playerCount: multiplayer.playerCount }, id);
      broadcastLocks();
      updateHud();
      updateLobbyPlayersUI();
      break;
    }
    case 'pstate':
      feedRemoteState(id, data.s);
      broadcast({ type: 'pstate', id, s: data.s }, id);
      break;
    case 'shoot':
      if (data.origin && data.dir) {
        spawnShotVisual(data.origin, data.dir, data.weapon, data.hitDist);
        broadcast({ ...data, id }, id);
      }
      break;
    case 'chat':
      if (data.text) {
        const sender = String(data.name || id).slice(0, 24);
        const clean = String(data.text).trim().slice(0, 160);
        if (clean) {
          appendChatLine(sender, clean);
          broadcast({ type: 'chat', id, name: sender, text: clean }, id);
        }
      }
      break;
    case 'hit':
    case 'hit_req': {
      if (settings.live && settings.mode==='zombies') return;
      const targetId = String(data.targetId);
      const dmg = Number(data.damage ?? data.amount ?? data.a) || 0;
      const attackerName = String(data.attackerName || data.source || id);
      if (targetId === multiplayer.localId) {
        hooks.arenaAttacker?.(id);
        hooks.applyPlayerDamage(dmg, attackerName);
      } else if (multiplayer.connections.has(targetId)) {
        multiplayer.connections.get(targetId)?.send({
          type: 'hit', attacker:id,
          targetId,
          damage: dmg,
          amount: dmg,
          weapon: data.weapon || 'pistol',
          attackerName,
          source: attackerName,
        });
      }
      break;
    }
    case 'car_req': {
      const idx = Number(data.idx);
      const owner = multiplayer.carOwners.get(idx);
      if (!owner || owner === id) {
        if (!owner) {
          multiplayer.carOwners.set(idx, id);
          const v = vehicles[idx];
          if (v && v.isTraffic) {
            hooks.onVehicleEnter(v);
            broadcast({ type: 'wevt', ev: { t: 'driver_eject', idx, by: id } });
            multiplayer.worldVersion++;
          }
          broadcastLocks();
        }
        multiplayer.connections.get(id)?.send({ type: 'car_grant', idx });
      } else multiplayer.connections.get(id)?.send({ type: 'car_deny', idx });
      break;
    }
    case 'car_exit':
      if (multiplayer.carOwners.get(Number(data.idx)) === id) { multiplayer.carOwners.delete(Number(data.idx)); broadcastLocks(); }
      break;
    case 'car_seat_req': {
      const idx = Number(data.idx);
      const seat = Number(data.seat);
      const v = vehicles[idx];
      const key = `${idx}:${seat}`;
      const occupied = v?.occupants.some(occupant => occupant.seat === seat);
      const reservedBy = seatReservations.get(key);
      if (!v || !Number.isInteger(seat) || seat < 1 || seat >= seatCapacity(v) || occupied || (reservedBy && reservedBy !== id)) {
        multiplayer.connections.get(id)?.send({ type: 'car_seat_deny', idx, seat });
        break;
      }
      seatReservations.set(key, id);
      multiplayer.connections.get(id)?.send({ type: 'car_seat_grant', idx, seat });
      setTimeout(() => {
        if (seatReservations.get(key) === id) seatReservations.delete(key);
      }, 5000);
      break;
    }
    case 'car_seat_cancel': {
      const key = `${Number(data.idx)}:${Number(data.seat)}`;
      if (seatReservations.get(key) === id) seatReservations.delete(key);
      break;
    }
    case 'wevt':
      if (data.ev) hostReceiveEvent(id, data.ev);
      break;
    case 'car_xform': {
      const v = vehicles[Number(data.idx)];
      if (v && multiplayer.carOwners.get(Number(data.idx)) === id) {
        Object.assign(v, data.transform);
        v.root.position.set(v.x, v.y, v.z);
        v.root.rotation.y = v.yaw;
      }
      break;
    }
    case 'digest_req':
      multiplayer.connections.get(id)?.send({ type: 'digest', digest: buildDigest() });
      break;
    case 'bye':
      try { multiplayer.connections.get(id)?.close(); } catch (_) {}
      guestDisconnected(id);
      break;
  }
}

export function mpStartGuest(hostUsername) {
  if (!window.Peer) { pushFeed('PEERJS COULD NOT LOAD', 'border-l-rose-500'); return false; }
  const hostName = sanitizeUsername(hostUsername, '');
  if (!hostName) {
    setConnectionStatus('ENTER THE HOST USERNAME', true);
    pushFeed('ENTER THE HOST USERNAME TO CONNECT', 'border-l-rose-500');
    return false;
  }
  if (peerIdForUsername(hostName) === peerIdForUsername(multiplayer.username)) {
    setConnectionStatus('YOU CANNOT JOIN YOUR OWN USERNAME', true);
    return false;
  }
  if (isActive()) mpResetConnectionState();
  captureBaseline();
  multiplayer.roomCode = hostName;
  multiplayer.hostUsername = hostName;
  multiplayer.mode = 'guest';
  const id = `G${Math.floor(Math.random() * 8999 + 1000)}${Math.floor(Math.random() * 10)}`;
  multiplayer.localId = id;
  multiplayer.hostId = '1';
  multiplayer.playerCount = 2;
  multiplayer.playerOrder = ['1', id];
  multiplayer.hasWelcomed = false;
  setConnectionStatus(`CONNECTING TO HOST ${hostName}...`);
  syncLobbyRoomCodeUI();
  updateHud();
  updateLobbyPlayersUI();

  const peer = new Peer(`gta-aura-player-${id}`, PEER_CONFIG);
  multiplayer.peer = peer;

  peer.on('open', () => {
    if (multiplayer.peer !== peer) return;
    const deadline = performance.now() + CONNECT_TIMEOUT_MS;
    clearConnectTimer();
    multiplayer.connectTimer = setTimeout(() => {
      if (multiplayer.peer === peer && !multiplayer.hostConnection?.open) {
        setConnectionStatus('CONNECTION TIMED OUT', true);
        pushFeed(`TIMED OUT CONNECTING TO ${hostName} — CHECK THE USERNAME OR HOST CONNECTION`, 'border-l-rose-500');
        mpResetConnectionState();
        showLobbyStep('join');
      }
    }, CONNECT_TIMEOUT_MS);
    connectToHost(peer, 0, deadline);
  });
  peer.on('error', err => {
    if (multiplayer.peer !== peer || multiplayer.migrating) return;
    if (err.type === 'network' && multiplayer.hostConnection?.open) return;
    const msg = err.type === 'peer-unavailable'
      ? `HOST ${hostName} NOT FOUND — CHECK THE USERNAME`
      : `COULD NOT JOIN HOST: ${err.type || 'CONNECTION'}`;
    setConnectionStatus(msg, true);
    mpResetConnectionState();
    showLobbyStep('join');
    pushFeed(msg, 'border-l-rose-500');
  });
  return true;
}

function connectToHost(peer, attempt, deadline = performance.now() + CONNECT_TIMEOUT_MS) {
  if (multiplayer.peer !== peer) return;
  const remaining = deadline - performance.now();
  if (remaining <= 0) {
    setConnectionStatus('CONNECTION TIMED OUT', true);
    pushFeed('CONNECTION TIMED OUT — CHECK THE HOST USERNAME OR NETWORK', 'border-l-rose-500');
    mpResetConnectionState();
    showLobbyStep('join');
    return;
  }

  const conn = peer.connect(peerIdForUsername(multiplayer.hostUsername || multiplayer.roomCode), { reliable: true });
  multiplayer.hostConnection = conn;
  let opened = false;

  const attemptWindow = Math.max(1, remaining);
  const timer = setTimeout(() => {
    if (!opened) {
      try { conn.close(); } catch (_) {}
      if (multiplayer.peer === peer && performance.now() + 600 < deadline) {
        setTimeout(() => connectToHost(peer, attempt + 1, deadline), 600);
      } else if (multiplayer.peer === peer) {
          setConnectionStatus('CONNECTION TIMED OUT', true);
          pushFeed(multiplayer.migrating ? 'MIGRATION TIMED OUT — HOST DISCONNECTED' : 'CONNECTION TIMED OUT — CHECK THE HOST USERNAME OR NETWORK', 'border-l-rose-500');
          mpResetConnectionState();
          showLobbyStep('join');
      }
    }
  }, attemptWindow);

  conn.on('open', () => {
    opened = true;
    clearTimeout(timer);
    clearConnectTimer();
    multiplayer.migrating = false;
    multiplayer.lastHostHeard = performance.now();
    startHeartbeatLoop();
    setConnectionStatus(`CONNECTED TO ${multiplayer.hostUsername || multiplayer.roomCode}`);
    if (!multiplayer.hasWelcomed) {
      conn.send({ type: 'hello', id: multiplayer.localId, name: multiplayer.username, s: currentState() });
    } else {
      conn.send({ type: 'rejoin', id: multiplayer.localId, name: multiplayer.username, order: multiplayer.playerOrder.slice(), s: currentState(), carIdx: gameState.inCar ? gameState.activeCarIndex : -1 });
    }
    updateHud();
    updateLobbyPlayersUI();
  });
  conn.on('data', data => {
    multiplayer.lastHostHeard = performance.now();
    guestData(data);
  });
  conn.on('close', () => {
    clearTimeout(timer);
    if (multiplayer.mode === 'guest' && !multiplayer.migrating && multiplayer.hostConnection === conn) {
      handleHostDisconnected('Host disconnected');
    }
  });
  conn.on('error', () => {
    clearTimeout(timer);
    if (!opened) {
      try { conn.close(); } catch (_) {}
      if (multiplayer.peer === peer && multiplayer.hostConnection === conn && performance.now() + 600 < deadline) {
        setTimeout(() => connectToHost(peer, attempt + 1, deadline), 600);
      } else    if (multiplayer.peer === peer && multiplayer.hostConnection === conn) {
        setConnectionStatus('CONNECTION TIMED OUT', true);
        pushFeed(multiplayer.migrating ? 'MIGRATION TIMED OUT — HOST DISCONNECTED' : 'CONNECTION TIMED OUT — CHECK THE HOST USERNAME OR NETWORK', 'border-l-rose-500');
        mpResetConnectionState();
        showLobbyStep('join');
      }
      return;
    }
    if (multiplayer.mode === 'guest' && !multiplayer.migrating && multiplayer.hostConnection === conn) {
      handleHostDisconnected('Host disconnected');
    }
  });
}

function guestData(data) {
  if (!data || typeof data !== 'object') return;
  switch (data.type) {
    case 'launch':
      if (!settings.live && multiplayer.hasWelcomed && configure(data.config)) launch();
      break;
    case 'welcome':
      if (!settings.live) configure(data.digest?.lobby);
      multiplayer.localId = data.playerId || multiplayer.localId;
      multiplayer.hasWelcomed = true;
      multiplayer.hostId = data.hostId || '1';
      multiplayer.roomCode = data.roomCode || multiplayer.roomCode;
      multiplayer.hostUsername = data.roomCode || multiplayer.hostUsername;
      multiplayer.playerCount = Number(data.playerCount) || 2;
      if (Array.isArray(data.order)) multiplayer.playerOrder = data.order;
      if (!multiplayer.playerOrder.includes(multiplayer.localId)) multiplayer.playerOrder.push(multiplayer.localId);
      for (const vehicleSeats of data.carSeats || []) {
        for (const occupant of vehicleSeats.occupants || []) {
          applyRemoteCarSeatEvent({ t: 'car_seat_enter', car: vehicleSeats.car, ...occupant });
        }
      }
      if (data.hostName) setRemotePlayerName(multiplayer.hostId, data.hostName);
      if (data.hostState) feedRemoteState(multiplayer.hostId, data.hostState);
      if (!settings.live && data.digest?.lobby?.live) launch();
      applyDigest(data.digest, { fullReset: true });
      syncLobbyRoomCodeUI();
      pushFeed('SYNCED WITH HOST — SAME CITY, SAME TIME', 'border-l-emerald-400');
      updateHud();
      updateLobbyPlayersUI();
      break;
    case 'roster':
      if (Array.isArray(data.order)) multiplayer.playerOrder = data.order;
      multiplayer.hostId = data.hostId || multiplayer.hostId;
      multiplayer.playerCount = Number(data.playerCount) || multiplayer.playerCount;
      for (const [id, r] of multiplayer.remotePlayers) {
        if (!multiplayer.playerOrder.includes(id)) {
          disposeRemoteVisuals(r);
          multiplayer.remotePlayers.delete(id);
        }
      }
      updateHud();
      updateLobbyPlayersUI();
      break;
    case 'pstate':
      feedRemoteState(data.id, data.s);
      break;
    case 'shoot':
      if (data.id !== multiplayer.localId && data.origin && data.dir) {
        spawnShotVisual(data.origin, data.dir, data.weapon, data.hitDist);
      }
      break;
    case 'chat':
      if (data.id !== multiplayer.localId && data.text) {
        const sender = String(data.name || data.id || 'PLAYER').slice(0, 24);
        const clean = String(data.text).trim().slice(0, 160);
        if (clean) appendChatLine(sender, clean);
      }
      break;
    case 'wstream':
      applyWorldStream(data);
      break;
    case 'wevt':
      if (data.ev) applyWorldEvent(data.ev);
      break;
    case 'digest':
      applyDigest(data.digest, { fullReset: false });
      break;
    case 'hit': {
      const dmg = Number(data.damage ?? data.amount) || 0;
      const attacker = String(data.attackerName || data.source || 'REMOTE PLAYER');
      hooks.arenaAttacker?.(data.attacker);
      if (dmg > 0) hooks.applyPlayerDamage(dmg, attacker);
      break;
    }
    case 'award':
      gameState.cash += Number(data.cash) || 0;
      if (data.item) addLeftItemToBag(data.item, 1);
      if (data.cash) pushFeed(`+$${data.cash} (KILL CREDIT)`, 'border-l-emerald-400');
      hooks.updateHUD();
      break;
    case 'mugged':
      gameState.cash = Math.max(0, gameState.cash - (Number(data.amount) || 0));
      pushFeed(`${data.npcName || 'THUG'} MUGGED YOU: -$${data.amount}`, 'border-l-rose-500');
      hooks.updateHUD();
      break;
    case 'locks':
      multiplayer.carOwners = new Map(data.owners || []);
      break;
    case 'car_grant': {
      const idx = Number(data.idx);
      const v = vehicles[idx];
      if (v && !gameState.inCar && !player.inCar && Math.hypot((v.x ?? 0) - player.x, (v.z ?? 0) - player.z) < 12) {
        multiplayer.grantBypass = idx;
        enterVehicle(idx, 0);
      }
      multiplayer.grantBypass = -1;
      if (!gameState.inCar && !player.inCar) {
        sendHost({ type: 'car_exit', idx });
      }
      break;
    }
    case 'car_deny':
      pushFeed('VEHICLE LOCKED BY ANOTHER PLAYER', 'border-l-rose-500');
      break;
    case 'car_seat_grant': {
      const idx = Number(data.idx);
      const seat = Number(data.seat);
      const v = vehicles[idx];
      if (v && Number.isInteger(seat) && !gameState.inCar && !player.inCar && Math.hypot((v.x ?? 0) - player.x, (v.z ?? 0) - player.z) < 12) {
        multiplayer.seatGrantBypass = `${idx}:${seat}`;
        enterVehicle(idx, seat);
        multiplayer.seatGrantBypass = '';
      }
      if (!gameState.inCar || gameState.activeCarIndex !== idx || vehicles[idx]?.localSeat !== seat) {
        sendHost({ type: 'car_seat_cancel', idx, seat });
      }
      break;
    }
    case 'car_seat_deny':
      pushFeed('THAT SEAT IS NO LONGER AVAILABLE', 'border-l-rose-500');
      break;
    case 'host_bye':
      handleHostDisconnected('Host disconnected');
      break;
  }
}

function handleHostDisconnected(reason = 'Host disconnected') {
  if (!isActive()) return;
  setConnectionStatus('HOST DISCONNECTED', true);
  pushFeed(reason, 'border-l-rose-500');
  mpResetConnectionState();
}

function mpShutdown() {
  if (!isActive()) return;
  const leaving = multiplayer.peer;
  if (isHost()) broadcast({ type:'host_bye' });
  else sendHost({type:'bye'});
  setTimeout(() => {
    if (multiplayer.peer === leaving) mpResetConnectionState();
  },120);
}

export function sendMultiplayerState(now) {
  if (!isActive()) return;
  if (isHost()) {
    if (now - multiplayer.lastPlayerSend >= PLAYER_MS) {
      multiplayer.lastPlayerSend = now;
      broadcast({ type: 'pstate', id: multiplayer.localId, s: currentState() });
    }
    if (now - multiplayer.lastWorldSend >= STREAM_MS && gameState.screen === 'playing') {
      multiplayer.lastWorldSend = now;
      sendWorldStreams();
    }
  } else if (multiplayer.hostConnection?.open) {
    if (now - multiplayer.lastPlayerSend >= PLAYER_MS) {
      multiplayer.lastPlayerSend = now;
      sendHost({ type: 'pstate', s: currentState() });
    }
    if (gameState.inCar && !gameState.isPassenger && now - multiplayer.lastVehicleSend >= CAR_MS) {
      multiplayer.lastVehicleSend = now;
      const v = vehicles[gameState.activeCarIndex];
      if (v) sendHost({ type: 'car_xform', idx: gameState.activeCarIndex,
        transform: { x: r2(v.x), y: r2(v.y), z: r2(v.z), yaw: r3(v.yaw), speed: r2(v.speed), steerAngle: r3(v.steerAngle), gearIndex: v.gearIndex, rpm: Math.round(v.rpm) } });
    }
  }
}

function mpDrawMap(ctx, X, Y) {
  if (!isActive()) return;
  for (const [id, r] of multiplayer.remotePlayers) {
    const px = r.renderX ?? r.x;
    const pz = r.renderZ ?? r.z;
    if (px === undefined || pz === undefined) continue;
    ctx.fillStyle = id === multiplayer.hostId ? '#f59e0b' : '#a855f7';
    ctx.beginPath();
    ctx.arc(X(px), Y(pz), 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
}

export function updateLobbyPlayersUI() {
  lobby?.refresh();
  const container = document.getElementById('mp-lobby-players');
  if (!container) return;
  container.innerHTML = '';

  const order = multiplayer.playerOrder.includes(multiplayer.localId)
    ? multiplayer.playerOrder
    : [...multiplayer.playerOrder, multiplayer.localId];

  for (const id of order) {
    const remote = multiplayer.remotePlayers.get(id);
    const isLocal = id === multiplayer.localId;
    const name = isLocal
      ? sanitizeUsername(multiplayer.username, 'PLAYER')
      : sanitizeUsername(remote?.name, id === multiplayer.hostId ? multiplayer.hostUsername || 'HOST' : id);

    const row = document.createElement('div');
    row.className = 'flex items-center gap-2 px-2 py-1.5 glass-panel text-sm font-tactical uppercase';

    const dot = document.createElement('span');
    dot.className = 'w-2 h-2 rounded-full bg-emerald-400';
    row.appendChild(dot);

    const nameSpan = document.createElement('span');
    nameSpan.className = 'text-white';
    nameSpan.textContent = name;
    row.appendChild(nameSpan);

    if (isLocal) {
      const youBadge = document.createElement('span');
      youBadge.className = 'text-[10px] text-amber-400 ml-auto';
      youBadge.textContent = '(YOU)';
      row.appendChild(youBadge);
    }

    if (id === multiplayer.hostId) {
      const hostBadge = document.createElement('span');
      hostBadge.className = isLocal ? 'text-[10px] text-sky-400 ml-1' : 'text-[10px] text-sky-400 ml-auto';
      hostBadge.textContent = '★';
      row.appendChild(hostBadge);
    }

    container.appendChild(row);
  }
}

const updateLobbyPlayerList = updateLobbyPlayersUI;

function showLobbyPanel(show) {
  const panel = document.getElementById('start-mp-panel');
  if (!panel) return;
  panel.style.display = show ? 'flex' : 'none';
  document.getElementById('start-menu')?.classList.toggle('is-settings-open', show);
  if (show) {
    panel.classList.remove('hidden');
  } else {
    panel.classList.add('hidden');
  }
}

function showLobbyStep(step) {
  document.getElementById('mp-username-step')?.classList.toggle('hidden', step !== 'username');
  document.getElementById('mp-join-step')?.classList.toggle('hidden', step !== 'join');
  document.getElementById('mp-lobby-connected')?.classList.toggle('hidden', step !== 'connected');
  if (step === 'connected') {
    document.getElementById('mp-lobby-players')?.classList.remove('hidden');
    document.getElementById('btn-mp-lobby-play')?.classList.remove('hidden');
    document.getElementById('mp-lobby-host-name')?.classList.remove('hidden');
  }
}

export function hostRoom() {
  const usernameInput = document.getElementById('mp-username-input');
  multiplayer.username = sanitizeUsername(usernameInput?.value, '');
  if (!multiplayer.username) {
    setConnectionStatus('ENTER A USERNAME BEFORE HOSTING', true);
    usernameInput?.focus();
    return;
  }
  if (!mpStartHost()) return;
  document.getElementById('mp-join-box')?.classList.add('hidden');
  showLobbyStep('connected');
  syncLobbyRoomCodeUI();
  updateLobbyPlayersUI();
}

export function joinRoom(hostUsername) {
  const usernameInput = document.getElementById('mp-username-input');
  multiplayer.username = sanitizeUsername(usernameInput?.value, '');
  if (!multiplayer.username) {
    setConnectionStatus('ENTER YOUR USERNAME FIRST', true);
    usernameInput?.focus();
    return;
  }
  const hostNameInput = document.getElementById('mp-host-username-input');
  const cleanHostName = sanitizeUsername(hostUsername || hostNameInput?.value, '');
  if (!cleanHostName) {
    setConnectionStatus('ENTER THE HOST USERNAME', true);
    hostNameInput?.focus();
    return;
  }
  if (!mpStartGuest(cleanHostName)) return;
  document.getElementById('mp-join-box')?.classList.add('hidden');
  showLobbyStep('connected');
  syncLobbyRoomCodeUI();
  updateLobbyPlayersUI();
}

export function initMultiplayer() {
  lobby = initLobby(multiplayer, joinRoom, mpShutdown);
  const openPanelBtn = document.getElementById('btn-open-mp-panel');
  const hostLobbyBtn = document.getElementById('btn-mp-host');
  const joinLobbyBtn = document.getElementById('btn-mp-join');
  const connectBtn = document.getElementById('btn-mp-connect');
  const backBtn = document.getElementById('btn-mp-back-to-hostjoin');
  const usernameInput = document.getElementById('mp-username-input');
  const hostNameInput = document.getElementById('mp-host-username-input');
  const playBtn = document.getElementById('btn-mp-lobby-play');
  const leaveBtn = document.getElementById('btn-mp-leave-lobby');

  const usernameStorageKey = 'grand-theft-aura-username';
  try {
    const savedUsername = localStorage.getItem(usernameStorageKey);
    if (usernameInput && savedUsername !== null) usernameInput.value = savedUsername;
  } catch {}
  if (usernameInput && usernameInput.value.trim()) {
    multiplayer.username = sanitizeUsername(usernameInput.value, 'PLAYER');
  }

  openPanelBtn?.addEventListener('click', () => {
    lobby.open();
    if (isActive()) {
      showLobbyStep('connected');
      syncLobbyRoomCodeUI();
    } else {
      document.getElementById('mp-join-box')?.classList.add('hidden');
      showLobbyStep('username');
    }
    updateLobbyPlayersUI();
    usernameInput?.focus();
  });

  const handleUsernameUpdate = () => {
    if (isHost()) {
      if (usernameInput) usernameInput.value = multiplayer.hostUsername;
      return;
    }
    multiplayer.username = sanitizeUsername(usernameInput?.value, 'PLAYER');
    try { localStorage.setItem(usernameStorageKey, usernameInput?.value.trim() || ''); } catch {}
    updateLobbyPlayersUI();
    if (isActive()) {
      multiplayer.lastPlayerSend = performance.now();
      sendHost({ type: 'pstate', s: currentState() });
    }
  };
  usernameInput?.addEventListener('input', handleUsernameUpdate);
  usernameInput?.addEventListener('change', handleUsernameUpdate);

  hostLobbyBtn?.addEventListener('click', () => {
    hostRoom();
  });

  joinLobbyBtn?.addEventListener('click', () => {
    document.getElementById('mp-join-box')?.classList.remove('hidden');
    showLobbyStep('join');
    hostNameInput?.focus();
  });

  backBtn?.addEventListener('click', () => {
    document.getElementById('mp-join-box')?.classList.add('hidden');
    showLobbyStep('username');
  });

  connectBtn?.addEventListener('click', () => {
    joinRoom(hostNameInput?.value || '');
  });

  playBtn?.addEventListener('click', () => {
    if (!isHost() || !multiplayer.peer?.open || settings.live) return;
    broadcast({type:'launch',config:{...settings}});
    launch();
  });

  leaveBtn?.addEventListener('click', () => {
    mpShutdown();
    document.getElementById('mp-join-box')?.classList.add('hidden');
    showLobbyStep('username');
    setConnectionStatus('');
  });

  usernameInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') hostLobbyBtn?.click();
  });

  hostNameInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') connectBtn?.click();
  });

  window.addEventListener('beforeunload', () => { lobby.hide(); mpShutdown(); });
  updateHud();
  updateLobbyPlayersUI();
}

export const initMultiplayerUI = initMultiplayer;

Object.assign(hooks, {
  setCharacterLOD,
  mpActive: isActive,
  mpIsHost: isHost,
  mpIsGuest: isGuest,
  mpLocalId: () => multiplayer.localId,
  mpTargets,
  mpHitPlayer,
  mpVehicleImpact,
  mpAward,
  mpWorldEvent,
  mpCarEnter,
  mpCarEnterSeat,
  mpCarExit,
  mpCarLocked,
  mpCarOwner,
  mpNpcLoot,
  mpGuestNpcFrame: guestNpcFrame,
  mpGuestCopFrame: guestCopFrame,
  mpGuestRatFrame: guestRatFrame,
  mpMeleeTargets,
  mpJetLocked,
  mpJetRemoteState: () => multiplayer.remoteJet,
  mpJetRenderRemote,
  mpDrawMap,
  mpShutdown,
});
window.__mp = multiplayer;
