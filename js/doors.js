import { kingpinProp } from './kingpinProps.js';
import { interiorMesh } from './interiorModels.js';
// =============================================================================
// doors.js — openable doors (press F)
//
// Buildings only ever had empty door OPENINGS. This module puts a real hinged leaf in them.
//
//  * Doors are registered from prefab specs (`doors: [...]` next to `parts`/`solids`, see
//    cityKit.addBuildingShell and worldObjects/shell.js). Registration is just data: a record
//    and, while closed, one invisible collision box that fills the opening.
//  * Meshes are created LAZILY: only doors within ACTIVATE_R of the player have a mesh, so a
//    city with hundreds of doors costs a handful of draw calls. Geometry is merged + cached.
//  * Open  -> collision box removed immediately (so you never get clipped by it).
//    Close -> refused while the player stands in the doorway; box re-added once shut.
//  * Doors left open close themselves a few seconds after the player has walked away.
//  * Multiplayer: toggles are broadcast as { t:'door' } world events (see multiplayer.js).
//
// Door frame convention: local +X runs along the wall, local +Z points OUT of the building.
// `yaw` rotates that frame into the world (three.js rotation.y).
// =============================================================================
import * as THREE from 'three';
import { chamferBox } from './trimGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { worldRoot } from './engine.js';
import { addSolidBox, removeSolidBox } from './worldkit.js';
import { gameState, hooks, player, pushFeed } from './state.js';
import { sfx } from './audio.js';

const ACTIVATE_R = 46;        // a mesh exists inside this radius
const DEACTIVATE_R = 62;
const NEAR_R = 14;            // candidates for interaction / auto-close bookkeeping
const AUTO_CLOSE_DIST = 16;
const AUTO_CLOSE_AFTER = 7;   // seconds open before auto-close can trigger
const OPEN_SPEED = 3.4;       // 1/seconds -> ~0.3s swing
const KICK_OPEN_SPEED = 11.5; // fast burst swing when sprinting
const KICK_OVERSHOOT = 1.12;  // slams slightly past normal open stop, then rebounds
const KICK_REBOUND = 0.94;
const MAX_SWING = Math.PI * 0.5 * 0.94;

const doors = [];
const byId = new Map();
let nearList = [];
let scanTimer = 0;
let animating = [];            // doors whose angle != target

// --------------------------------------------------------------------------- geometry kit
const _geoCache = new Map();
const _matCache = new Map();
const _glassMat = new THREE.MeshStandardMaterial({
  color: 0xbfe3f5, transparent: true, opacity: 0.32, roughness: 0.05, metalness: 0.1,
  envMapIntensity: 1.6, side: THREE.DoubleSide, depthWrite: false
});

function bx(w, h, d, x, y, z, hex) {
  const g = chamferBox(w, h, d);
  g.translate(x, y, z);
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
function shade(hex, k) {
  const c = new THREE.Color(hex);
  c.multiplyScalar(k);
  return c.getHex();
}
function doorMat(style) {
  const finish = style === 'wood' ? 'wood' : 'brushedsteel';
  let m = _matCache.get(finish);
  if (!m) {
    const wood = finish === 'wood';
    m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: wood ? .54 : .43, metalness: wood ? 0 : .56 });
    m.userData.finish = finish;
    m.userData.localFinish = true;
    _matCache.set(finish, m);
  }
  return m;
}

/**
 * Build one leaf geometry. The leaf's HINGE EDGE is at x = 0 and it extends along -x for a
 * leaf whose hinge sits on +x (the mesh is mirrored for the other hinge side by the caller).
 * Returned as { frame, glass|null } — frame is one merged vertex-coloured mesh.
 */
function leafGeometry(style, w, h, hex) {
  const key = `${style}|${w.toFixed(2)}|${h.toFixed(2)}|${hex}`;
  let hit = _geoCache.get(key);
  if (hit) return hit;
  const t = 0.07;
  const cx = -w / 2;                       // leaf centre relative to the hinge
  const parts = [];
  const handleHex = 0xc8a24a;
  if (style === 'glass') {
    const f = 0.1;
    const frame = 0x2d3238;
    parts.push(bx(f, h, t, -f / 2, h / 2, 0, frame));                 // hinge stile
    parts.push(bx(f, h, t, -w + f / 2, h / 2, 0, frame));             // lock stile
    parts.push(bx(w, f, t, cx, f / 2, 0, frame));                     // bottom rail
    parts.push(bx(w, f * 1.1, t, cx, h - f * 0.55, 0, frame));        // top rail
    parts.push(bx(w - 2 * f, 0.07, t * 0.8, cx, h * 0.45, 0, frame)); // push bar rail
    parts.push(bx(0.03, 0.6, 0.06, -w + f + 0.08, h * 0.5, t * 0.9, 0xd9dde2)); // pull handle
    parts.push(bx(0.03, 0.6, 0.06, -w + f + 0.08, h * 0.5, -t * 0.9, 0xd9dde2));
    const glass = new THREE.BoxGeometry(w - 2 * f, h - 2.2 * f, 0.012);
    glass.translate(cx, h / 2, 0);
    hit = { frame: mergeGeometries(parts), glass };
  } else if (style === 'garage') {
    // roller / sectional door: hangs from its TOP edge (y from -h..0)
    const slats = Math.max(4, Math.round(h / 0.32));
    const sh = h / slats;
    for (let i = 0; i < slats; i++) {
      parts.push(bx(w, sh * 0.88, 0.09, 0, -h + sh * (i + 0.5), 0, shade(hex, i % 2 ? 0.94 : 1.0)));
    }
    parts.push(bx(0.5, 0.1, 0.12, 0, -h + 1.0, 0.08, 0x30343a));
    hit = { frame: mergeGeometries(parts), glass: null };
  } else if (style === 'rustySteel') {
    parts.push(bx(w, h, t, cx, h / 2, 0, hex));
    for (let i = 0; i < 22; i++) {
      const x = -w * (0.07 + ((i * 17) % 23) / 26);
      const y = h * (0.04 + ((i * 11) % 23) / 25);
      parts.push(bx(w * (0.035 + i % 4 * 0.019), h * (0.025 + i % 3 * 0.033), .008, x, y, t / 2, i % 2 ? 0x855132 : 0x52352a));
    }
    parts.push(bx(.08, .13, .18, -w + .15, h * .49, 0, 0x303533));
    hit = { frame: mergeGeometries(parts), glass: null };
  } else if (style === 'metal') {
    parts.push(bx(w, h, t, cx, h / 2, 0, hex));
    parts.push(bx(w * 0.62, 0.16, t * 1.5, cx, h * 0.72, 0, 0x1d242b));     // vision slit
    parts.push(bx(0.07, 0.07, 0.22, -w + 0.13, h * 0.5, 0, handleHex));
    parts.push(bx(0.06, h * 0.9, 0.025, -0.04, h / 2, t * 0.52, shade(hex, 0.8)));
    hit = { frame: mergeGeometries(parts), glass: null };
  } else {
    // wood / panel door
    parts.push(bx(w, h, t, cx, h / 2, 0, hex));
    const pw = (w - 0.32) / 2, ph1 = h * 0.34, ph2 = h * 0.26;
    const panel = shade(hex, 0.86);
    for (const sgn of [1, -1]) {
      const px = cx + sgn * (pw / 2 + 0.04);
      parts.push(bx(pw, ph1, 0.035, px, h * 0.27, t * 0.5, panel));
      parts.push(bx(pw, ph2, 0.035, px, h * 0.72, t * 0.5, panel));
      parts.push(bx(pw, ph1, 0.035, px, h * 0.27, -t * 0.5, panel));
      parts.push(bx(pw, ph2, 0.035, px, h * 0.72, -t * 0.5, panel));
    }
    // knob + back plate on both sides
    for (const sgn of [1, -1]) {
      parts.push(bx(0.07, 0.14, 0.02, -w + 0.14, h * 0.5, sgn * (t * 0.5 + 0.01), handleHex));
      parts.push(bx(0.07, 0.07, 0.09, -w + 0.14, h * 0.5, sgn * (t * 0.5 + 0.05), handleHex));
    }
    hit = { frame: mergeGeometries(parts), glass: null };
  }
  _geoCache.set(key, hit);
  return hit;
}

// --------------------------------------------------------------------------- registration
let _seq = 0;

/**
 * def: { id?, x, y, z, yaw, w, h, kind: 'single'|'double'|'roller', style, color, hinge, tag }
 * (x,y,z) = centre of the opening at floor level, ON the wall plane.
 */
export function registerDoor(def) {
  const id = def.id || `door_${_seq++}`;
  if (byId.has(id)) return byId.get(id);
  const d = {
    id,
    x: def.x, y: def.y, z: def.z,
    yaw: def.yaw || 0,
    w: def.w, h: def.h,
    kind: def.kind || 'single',
    style: def.style || 'wood',
    locked: Boolean(def.locked),
    color: def.color ?? 0x6b4a2f,
    hinge: def.hinge === -1 ? -1 : 1,
    open: false, angle: 0, target: 0,
    lastDir: 1, kickDir: 1, speed: OPEN_SPEED, kickBounce: 0, kickSilent: false,
    openedAt: 0,
    box: null, group: null, leaves: null, active: false
  };
  // AABB of the opening (rotated rectangle w × 0.22)
  const s = Math.abs(Math.sin(d.yaw)), c = Math.abs(Math.cos(d.yaw));
  const hw = d.w / 2, ht = 0.11;
  d.hx = hw * c + ht * s;
  d.hz = hw * s + ht * c;
  d.reach = Math.max(2.5, d.w * 0.5 + 1.5);
  addBox(d);
  doors.push(d);
  byId.set(id, d);
  return d;
}

function addBox(d) {
  if (d.box) return;
  d.box = addSolidBox(d.x - d.hx, d.x + d.hx, d.y, d.y + d.h, d.z - d.hz, d.z + d.hz, 'door', false);
  if (Math.abs(Math.sin(2*d.yaw))>1e-5) {
    d.box.oriented = { c:Math.cos(d.yaw), s:Math.sin(d.yaw), hx:d.w/2, hz:.11 };
  }
}
function dropBox(d) {
  if (!d.box) return;
  removeSolidBox(d.box);
  d.box = null;
}

export function registerDoors(list, placementId) {
  if (!list || !list.length) return;
  for (let i = 0; i < list.length; i++) {
    registerDoor({ ...list[i], id: `${placementId}#${i}` });
  }
}

export function retireDoors(placementId, shellDoor) {
  for (let i=shellDoor ? -1 : 0; ; i++) {
    const d = byId.get(i<0 ? shellDoor : placementId+'#'+i);
    if (!d) break;
    d.removed = true;
    const index=animating.indexOf(d);
    if (index>=0) animating.splice(index,1);
    if (d.rolling) rollerSound(d,'cancel');
    dropBox(d);
    if (d.group) disposeMesh(d);
  }
  scanTimer = 0;
}

// The mission house has one locked entrance, independent of its mesh.
export function setMissionDoorPresent(placementId, present) {
  const d = byId.get(placementId+'#0');
  if (!d || !d.locked) return;
  d.removed = !present;
  if (present) addBox(d);
  else { dropBox(d); if (d.group) disposeMesh(d); }
  scanTimer = 0;
}

export function resetDoors() {
  for (const d of doors) {
    if (d.rolling) rollerSound(d, 'cancel');
    if (d.group) { worldRoot.remove(d.group); d.group = null; }
    if (d.box) { removeSolidBox(d.box); d.box = null; }
  }
  doors.length = 0;
  byId.clear();
  nearList = [];
  animating = [];
  scanTimer = 0;
  _seq = 0;
}

// --------------------------------------------------------------------------- meshes
function buildMesh(d) {
  const g = new THREE.Group();
  g.position.set(d.x, d.y, d.z);
  g.rotation.y = d.yaw;
  const mat = doorMat(d.style);
  const leaves = [];
  const mk = (style, w, hingeSign, xPos) => {
    const model = style === "wood" ? interiorMesh("door", d.color) : null;
    const pivot = new THREE.Group();
    pivot.position.set(xPos, 0, 0);
    if (model) {
      model.scale.set(w * hingeSign, d.h-.03, 1);
      model.traverse(child => { if (child.isMesh) child.castShadow = true; });
      pivot.add(model);
      g.add(pivot);
      leaves.push({ pivot, sign: hingeSign });
      return;
    }
    const rusty = style === 'rustySteel' && kingpinProp('rusty_keep_out_door');
    if (rusty) {
      rusty.scale.set(w / 1.47 * hingeSign, (d.h - .03) / 2.47, 1);
      pivot.add(rusty); g.add(pivot); leaves.push({ pivot, sign: hingeSign });
      return;
    }
    const geo = leafGeometry(style, w, d.h - 0.03, d.color);
    const leaf = new THREE.Mesh(geo.frame, mat);
    leaf.castShadow = true;
    leaf.receiveShadow = true;
    leaf.matrixAutoUpdate = true;
    // geometry has its hinge at x=0 extending toward -x; mirror for a +x... hinge on the -x side
    if (hingeSign < 0) leaf.scale.x = -1;
    pivot.add(leaf);
    if (style === 'rustySteel') {
      if (!_matCache.has('keepOut')) {
        const canvas = document.createElement('canvas');
        canvas.width = 512; canvas.height = 256;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#d4c4a4'; ctx.fillRect(0, 0, 512, 256);
        ctx.strokeStyle = '#9b382b'; ctx.lineWidth = 18; ctx.strokeRect(12, 12, 488, 232);
        ctx.fillStyle = '#201b19'; ctx.font = 'bold 86px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('KEEP OUT', 256, 128);
        const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace;
        _matCache.set('keepOut', new THREE.MeshStandardMaterial({ map: texture, roughness: .88 }));
      }
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(w * .77, w * .385), _matCache.get('keepOut'));
      sign.position.set(-hingeSign * w / 2, d.h * .72, .046);
      pivot.add(sign);
    }
    if (geo.glass) {
      const gl = new THREE.Mesh(geo.glass, _glassMat);
      gl.renderOrder = 3;
      if (hingeSign < 0) gl.scale.x = -1;
      pivot.add(gl);
    }
    g.add(pivot);
    leaves.push({ pivot, sign: hingeSign });
  };
  if (d.kind === 'roller') {
    const geo = leafGeometry('garage', d.w - 0.06, d.h - 0.04, d.color);
    const pivot = new THREE.Group();
    pivot.position.set(0, d.h - 0.02, 0);
    const leaf = new THREE.Mesh(geo.frame, mat);
    leaf.castShadow = true;
    pivot.add(leaf);
    g.add(pivot);
    leaves.push({ pivot, sign: 0 });
  } else if (d.kind === 'double') {
    const lw = d.w / 2 - 0.015;
    mk(d.style, lw, 1, d.w / 2 - 0.015);       // hinge on +x edge, leaf toward -x
    mk(d.style, lw, -1, -d.w / 2 + 0.015);     // hinge on -x edge, leaf toward +x
  } else {
    const hs = d.hinge;
    mk(d.style, d.w - 0.03, hs, hs * (d.w / 2 - 0.015));
  }
  d.leaves = leaves;
  d.group = g;
  poseDoor(d);
  worldRoot.add(g);
}

function poseDoor(d) {
  if (!d.leaves) return;
  const a = d.angle;
  if (d.kind === 'roller') {
    d.leaves[0].pivot.scale.y = Math.max(0.1, 1 - Math.abs(a) * 0.9);
    return;
  }
  for (const l of d.leaves) l.pivot.rotation.y = -l.sign * a * MAX_SWING;
}

function disposeMesh(d) {
  if (!d.group) return;
  worldRoot.remove(d.group);
  d.group = null;
  d.leaves = null;       // geometry/material are shared + cached: nothing to dispose per door
}

// --------------------------------------------------------------------------- interaction
function playerInDoorway(d, pad = 0.55) {
  return Math.abs(player.x - d.x) < d.hx + pad && Math.abs(player.z - d.z) < d.hz + pad && Math.abs(player.y - d.y) < 2.6;
}

export function getNearestDoor() {
  if (gameState.inCar) return null;
  let best = null, bd = 1e9;
  for (let i = 0; i < nearList.length; i++) {
    const d = nearList[i];
    if (d.removed) continue;
    if (Math.abs(player.y - d.y) > 2.4) continue;
    const dx = player.x - d.x, dz = player.z - d.z;
    const dist = Math.hypot(dx, dz);
    // doors wider than the usual 1m leaf: measure to the nearest point of the opening
    const eff = d.w > 2.6 ? Math.max(0, dist - d.w * 0.35) : dist;
    if (eff < d.reach && eff < bd) { best = d; bd = eff; }
  }
  return best;
}

function canKickDoor(d) {
  return Boolean(d && !d.open && d.kind !== 'roller');
}

function doorKickDir(d) {
  const nx = Math.sin(d.yaw), nz = Math.cos(d.yaw); // local +Z points out of building
  const sideDot = (player.x - d.x) * nx + (player.z - d.z) * nz;
  if (Math.abs(sideDot) >= 0.08) return sideDot >= 0 ? 1 : -1;
  // Fallback to player facing vector if standing right on the wall plane
  const fwdDot = -Math.sin(player.yaw) * nx + -Math.cos(player.yaw) * nz;
  return fwdDot <= 0 ? 1 : -1;
}

export function doorPromptText(d = getNearestDoor()) {
  if (!d) return null;
  if (d.locked) return 'LOCKED DOOR';
  if (d.open) return 'CLOSE DOOR';
  return (canKickDoor(d) && player.sprinting) ? 'KICK DOOR' : 'OPEN DOOR';
}

function rollerSound(d, state) {
  d.rolling = state === 'move';
  const source = { x: d.x, y: d.y + d.h * (0.05 + d.angle * 0.9), z: d.z };
  sfx.loopAt('roller:' + d.id, 'doorRoll', source, d.rolling ? 0.5 : 0, d.open ? 1.15 : 1);
  if (state === 'stop') sfx.playAt('doorStop', source, 0.65, d.open ? 1.12 : 0.94);
}

function doorSound(d, opening, kicked = false) {
  const source = { x: d.x, y: d.y + d.h * 0.48, z: d.z };
  const metal = d.style === 'metal' || d.style === 'rustySteel';
  const pitch = d.style === 'glass' ? 1.2 : opening ? 1.05 : 0.9;
  sfx.playAt(metal ? 'metal' : 'door', source, kicked ? 0.86 : opening ? 0.45 : 0.58, pitch);
  if (kicked) sfx.playAt('hit', source, 0.7, 0.82);
}

export function setDoorOpen(d, open, silent = false, opts = null) {
  if (!d || d.removed || d.open === open || (open && d.locked)) return false;
  const kick = Boolean(open && opts && opts.kick && d.kind !== 'roller');
  const kickDir = kick ? (opts.kickDir === -1 ? -1 : 1) : 1;
  d.open = open;
  if (open) {
    if (d.style === 'rustySteel' && !gameState.kingpinDoorOpened) {
      gameState.kingpinDoorOpened = true;
      if (!gameState.kingpinJobReceived) gameState.kingpinEntrancePending = true;
    }
    d.lastDir = kick ? kickDir : 1;
    d.kickDir = d.lastDir;
    d.kickBounce = kick ? 1 : 0;
    d.kickSilent = silent;
    d.speed = kick ? KICK_OPEN_SPEED : OPEN_SPEED;
    d.target = kick ? kickDir * KICK_OVERSHOOT : 1;
    dropBox(d);
    d.openedAt = performance.now() / 1000;
  } else {
    d.kickBounce = 0;
    d.kickSilent = false;
    d.speed = OPEN_SPEED;
    d.target = 0;
  }
  if (!animating.includes(d)) animating.push(d);
  if (d.kind === 'roller') {
    if (!silent || d.rolling) rollerSound(d, silent ? 'cancel' : 'move');
  } else if (!silent) doorSound(d, open, kick);
  return true;
}

export function setDoorOpenRemote(id, open, kick = false, kickDir = 1) {
  const d = byId.get(id);
  if (d) setDoorOpen(d, !!open, false, kick ? { kick: true, kickDir: kickDir === -1 ? -1 : 1 } : null);
}

export function tryToggleNearbyDoor() {
  if (gameState.inCar || gameState.inventoryOpen || gameState.mapOpen || gameState.settingsOpen) return false;
  const d = getNearestDoor();
  if (!d) return false;
  if (d.locked) { pushFeed('THE DOOR IS LOCKED', 'border-l-amber-400'); return true; }
  let kicked = false;
  let kickDir = 1;
  if (d.open) {
    if (playerInDoorway(d)) { pushFeed('SOMETHING IS IN THE WAY', 'border-l-amber-400'); return true; }
    setDoorOpen(d, false);
  } else if (canKickDoor(d) && player.sprinting) {
    kicked = true;
    kickDir = doorKickDir(d);
    setDoorOpen(d, true, false, { kick: true, kickDir });
    try { hooks.triggerDoorKick?.(d, kickDir); } catch (_) { /* no visual hook */ }
  } else {
    setDoorOpen(d, true);
  }
  const ev = kicked ? { t: 'door', id: d.id, open: d.open, kick: true, kickDir } : { t: 'door', id: d.id, open: d.open };
  try { hooks.mpWorldEvent(ev); } catch (_) { /* offline */ }
  return true;
}

// --------------------------------------------------------------------------- per-frame
export function updateDoors(dt) {
  if (!doors.length) return;
  // periodic scan (not per frame): activation radius, near list, auto-close
  scanTimer -= dt;
  if (scanTimer <= 0) {
    scanTimer = 0.2;
    nearList = [];
    const px = player.x, pz = player.z;
    const now = performance.now() / 1000;
    for (let i = 0; i < doors.length; i++) {
      const d = doors[i];
      if (d.removed) continue;
      const dx = d.x - px, dz = d.z - pz;
      const dist2 = dx * dx + dz * dz;
      if (dist2 < NEAR_R * NEAR_R) nearList.push(d);
      if (!d.group && dist2 < ACTIVATE_R * ACTIVATE_R) buildMesh(d);
      else if (d.group && dist2 > DEACTIVATE_R * DEACTIVATE_R && !animating.includes(d)) disposeMesh(d);
      if (d.open && dist2 > AUTO_CLOSE_DIST * AUTO_CLOSE_DIST && now - d.openedAt > AUTO_CLOSE_AFTER) {
        setDoorOpen(d, false, true);
      }
    }
  }
  if (animating.length) {
    for (let i = animating.length - 1; i >= 0; i--) {
      const d = animating[i];
      const diff = d.target - d.angle;
      const step = (d.speed || OPEN_SPEED) * dt;
      if (Math.abs(diff) <= step) d.angle = d.target; else d.angle += Math.sign(diff) * step;
      poseDoor(d);
      if (d.rolling && d.angle !== d.target) rollerSound(d, 'move');
      if (d.angle === d.target) {
        if (d.kickBounce === 1) {
          if (!d.kickSilent) doorSound(d, false);
          d.kickBounce = 2;
          d.speed = 4.2;
          d.target = d.kickDir * KICK_REBOUND;
          continue;
        }
        if (d.kickBounce === 2) {
          d.kickBounce = 0;
          d.speed = 2.4;
          d.target = d.kickDir * 1.0;
          continue;
        }
        d.speed = OPEN_SPEED;
        if (!d.open && !d.box) {
          // fully shut: re-arm collision unless the player has wandered into the doorway
          if (playerInDoorway(d, 0.2)) { d.open = true; d.target = d.lastDir || 1; continue; }
          addBox(d);
        }
        if (d.rolling) rollerSound(d, 'stop');
        animating.splice(i, 1);
      }
    }
  }
}
